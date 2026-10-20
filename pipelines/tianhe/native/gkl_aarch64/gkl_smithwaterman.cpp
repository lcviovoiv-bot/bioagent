// Drop-in aarch64 replacement for Intel GKL's libgkl_smithwaterman.so.
//
// GATK 4.3 ships that library as an x86 AVX build only. On aarch64 it falls back to
// SmithWatermanJavaAligner. This file exports the same JNI symbols GATK loads through
// IntelSmithWaterman, using a scalar port of that Java aligner's scoring, backtrack
// priorities and CIGAR tie-breaks so results match byte for byte (see SmithWatermanOracle).

#include <jni.h>

#include <algorithm>
#include <climits>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

namespace {

constexpr int kSoftclip = 9;
constexpr int kIndel = 10;
constexpr int kLeadingIndel = 11;
constexpr int kIgnore = 12;
constexpr int kMatrixMinCutoff = static_cast<int>(-1.0e8);

enum class State { Match, Insertion, Deletion, Clip };

struct Alignment {
  std::string cigar;
  int offset = 0;
};

int last_index_of(const uint8_t* ref, int n, const uint8_t* alt, int m) {
  if (m > n) return -1;
  for (int i = n - m; i >= 0; i--) {
    if (std::memcmp(ref + i, alt, static_cast<size_t>(m)) == 0) return i;
  }
  return -1;
}

void append_element(std::vector<std::pair<State, int>>& out, State state, int length) {
  if (length <= 0) return;
  if (!out.empty() && out.back().first == state) out.back().second += length;
  else out.emplace_back(state, length);
}

char op_char(State s) {
  switch (s) {
    case State::Match: return 'M';
    case State::Insertion: return 'I';
    case State::Deletion: return 'D';
    case State::Clip: return 'S';
  }
  return 'M';
}

std::string cigar_string(const std::vector<std::pair<State, int>>& elems) {
  std::string out;
  for (auto it = elems.rbegin(); it != elems.rend(); ++it) {
    out += std::to_string(it->second);
    out.push_back(op_char(it->first));
  }
  return out;
}

Alignment align_sw(const uint8_t* reference, int ref_len, const uint8_t* alternate, int alt_len, int match,
                   int mismatch, int open, int extend, int strategy) {
  Alignment result;
  if (ref_len <= 0 || alt_len <= 0) {
    result.offset = -1;
    return result;
  }

  if (strategy == kSoftclip || strategy == kIgnore) {
    const int idx = last_index_of(reference, ref_len, alternate, alt_len);
    if (idx >= 0) {
      result.cigar = std::to_string(alt_len) + "M";
      result.offset = idx;
      return result;
    }
  }

  const int nrow = ref_len + 1;
  const int ncol = alt_len + 1;
  std::vector<int> sw(static_cast<size_t>(nrow) * ncol, 0);
  std::vector<int> btrack(static_cast<size_t>(nrow) * ncol, 0);
  auto at = [&](int i, int j) -> int& { return sw[static_cast<size_t>(i) * ncol + j]; };
  auto bt = [&](int i, int j) -> int& { return btrack[static_cast<size_t>(i) * ncol + j]; };

  const int low_init = INT32_MIN / 2;
  std::vector<int> best_gap_v(static_cast<size_t>(ncol) + 1, low_init);
  std::vector<int> gap_size_v(static_cast<size_t>(ncol) + 1, 0);
  std::vector<int> best_gap_h(static_cast<size_t>(nrow) + 1, low_init);
  std::vector<int> gap_size_h(static_cast<size_t>(nrow) + 1, 0);

  if (strategy == kIndel || strategy == kLeadingIndel) {
    at(0, 1) = open;
    int current = open;
    for (int i = 2; i < ncol; i++) {
      current += extend;
      at(0, i) = current;
    }
    at(1, 0) = open;
    current = open;
    for (int i = 2; i < nrow; i++) {
      current += extend;
      at(i, 0) = current;
    }
  }

  for (int i = 1; i < nrow; i++) {
    const uint8_t a_base = reference[i - 1];
    for (int j = 1; j < ncol; j++) {
      const uint8_t b_base = alternate[j - 1];
      const int step_diag = at(i - 1, j - 1) + (a_base == b_base ? match : mismatch);

      int prev_gap = at(i - 1, j) + open;
      best_gap_v[j] += extend;
      if (prev_gap > best_gap_v[j]) {
        best_gap_v[j] = prev_gap;
        gap_size_v[j] = 1;
      } else {
        gap_size_v[j]++;
      }
      const int step_down = best_gap_v[j];
      const int kd = gap_size_v[j];

      prev_gap = at(i, j - 1) + open;
      best_gap_h[i] += extend;
      if (prev_gap > best_gap_h[i]) {
        best_gap_h[i] = prev_gap;
        gap_size_h[i] = 1;
      } else {
        gap_size_h[i]++;
      }
      const int step_right = best_gap_h[i];
      const int ki = gap_size_h[i];

      const bool diag_highest_or_equal = (step_diag >= step_down) && (step_diag >= step_right);
      if (diag_highest_or_equal) {
        at(i, j) = std::max(kMatrixMinCutoff, step_diag);
        bt(i, j) = 0;
      } else if (step_right >= step_down) {
        at(i, j) = std::max(kMatrixMinCutoff, step_right);
        bt(i, j) = -ki;
      } else {
        at(i, j) = std::max(kMatrixMinCutoff, step_down);
        bt(i, j) = kd;
      }
    }
  }

  int p1 = 0, p2 = 0;
  int maxscore = INT32_MIN;
  int segment_length = 0;

  if (strategy == kIndel) {
    p1 = ref_len;
    p2 = alt_len;
  } else {
    p2 = alt_len;
    for (int i = 1; i < nrow; i++) {
      const int cur = at(i, alt_len);
      if (cur >= maxscore) {
        p1 = i;
        maxscore = cur;
      }
    }
    if (strategy != kLeadingIndel) {
      for (int j = 1; j < ncol; j++) {
        const int cur = at(ref_len, j);
        if (cur > maxscore || (cur == maxscore && std::abs(ref_len - j) < std::abs(p1 - p2))) {
          p1 = ref_len;
          p2 = j;
          maxscore = cur;
          segment_length = alt_len - j;
        }
      }
    }
  }

  std::vector<std::pair<State, int>> lce;
  if (segment_length > 0 && strategy == kSoftclip) {
    append_element(lce, State::Clip, segment_length);
    segment_length = 0;
  }

  State state = State::Match;
  do {
    const int btr = bt(p1, p2);
    State new_state;
    int step_length = 1;
    if (btr > 0) {
      new_state = State::Deletion;
      step_length = btr;
    } else if (btr < 0) {
      new_state = State::Insertion;
      step_length = -btr;
    } else {
      new_state = State::Match;
    }

    switch (new_state) {
      case State::Match:
        p1--;
        p2--;
        break;
      case State::Insertion:
        p2 -= step_length;
        break;
      case State::Deletion:
        p1 -= step_length;
        break;
      case State::Clip:
        break;
    }

    if (new_state == state) segment_length += step_length;
    else {
      if (segment_length > 0) append_element(lce, state, segment_length);
      segment_length = step_length;
      state = new_state;
    }
  } while (p1 > 0 && p2 > 0);

  int alignment_offset;
  if (strategy == kSoftclip) {
    append_element(lce, state, segment_length);
    if (p2 > 0) append_element(lce, State::Clip, p2);
    alignment_offset = p1;
  } else if (strategy == kIgnore) {
    append_element(lce, state, segment_length + p2);
    alignment_offset = p1 - p2;
  } else {
    append_element(lce, state, segment_length);
    if (p1 > 0) append_element(lce, State::Deletion, p1);
    else if (p2 > 0) append_element(lce, State::Insertion, p2);
    alignment_offset = 0;
  }

  result.cigar = cigar_string(lce);
  result.offset = alignment_offset;
  return result;
}

}  // namespace

extern "C" {

JNIEXPORT void JNICALL Java_com_intel_gkl_smithwaterman_IntelSmithWaterman_initNative(JNIEnv*, jclass) {}

JNIEXPORT jint JNICALL Java_com_intel_gkl_smithwaterman_IntelSmithWaterman_alignNative(
    JNIEnv* env, jclass, jbyteArray ref, jbyteArray alt, jbyteArray cigar, jint match, jint mismatch, jint open,
    jint extend, jbyte strategy) {
  if (!ref || !alt || !cigar) {
    jclass ex = env->FindClass("java/lang/NullPointerException");
    if (ex) env->ThrowNew(ex, "null Smith-Waterman argument");
    return -1;
  }
  const jsize ref_len = env->GetArrayLength(ref);
  const jsize alt_len = env->GetArrayLength(alt);
  const jsize cigar_len = env->GetArrayLength(cigar);
  if (ref_len <= 0 || alt_len <= 0 || cigar_len <= 0) {
    jclass ex = env->FindClass("java/lang/IllegalArgumentException");
    if (ex) env->ThrowNew(ex, "empty Smith-Waterman sequence");
    return -1;
  }
  jboolean is_copy = JNI_FALSE;
  jbyte* ref_bytes = env->GetByteArrayElements(ref, &is_copy);
  jbyte* alt_bytes = env->GetByteArrayElements(alt, &is_copy);
  jbyte* cigar_bytes = env->GetByteArrayElements(cigar, &is_copy);
  if (!ref_bytes || !alt_bytes || !cigar_bytes) {
    if (ref_bytes) env->ReleaseByteArrayElements(ref, ref_bytes, JNI_ABORT);
    if (alt_bytes) env->ReleaseByteArrayElements(alt, alt_bytes, JNI_ABORT);
    if (cigar_bytes) env->ReleaseByteArrayElements(cigar, cigar_bytes, JNI_ABORT);
    jclass ex = env->FindClass("java/lang/OutOfMemoryError");
    if (ex) env->ThrowNew(ex, "GetByteArrayElements failed");
    return -1;
  }

  Alignment aln = align_sw(reinterpret_cast<const uint8_t*>(ref_bytes), ref_len,
                           reinterpret_cast<const uint8_t*>(alt_bytes), alt_len, match, mismatch, open, extend,
                           static_cast<int>(strategy));

  std::memset(cigar_bytes, 0, static_cast<size_t>(cigar_len));
  const size_t n = std::min(static_cast<size_t>(cigar_len), aln.cigar.size());
  if (n > 0) std::memcpy(cigar_bytes, aln.cigar.data(), n);

  env->ReleaseByteArrayElements(ref, ref_bytes, JNI_ABORT);
  env->ReleaseByteArrayElements(alt, alt_bytes, JNI_ABORT);
  env->ReleaseByteArrayElements(cigar, cigar_bytes, 0);
  return aln.offset;
}

JNIEXPORT void JNICALL Java_com_intel_gkl_smithwaterman_IntelSmithWaterman_doneNative(JNIEnv*, jclass) {}

}  // extern "C"
