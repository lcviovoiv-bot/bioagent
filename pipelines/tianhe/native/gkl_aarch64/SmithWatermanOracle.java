import com.intel.gkl.smithwaterman.IntelSmithWaterman;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Random;

/**
 * Compares the native aarch64 Smith-Waterman (libgkl_smithwaterman.so) with a standalone
 * port of GATK's SmithWatermanJavaAligner on random sequences. Requires exact CIGAR and
 * alignment-offset equality (no numeric tolerance).
 *
 *   cd pipelines/tianhe/native/gkl_aarch64
 *   ./build.sh lib
 *   javac SmithWatermanOracle.java com/intel/gkl/smithwaterman/IntelSmithWaterman.java
 *   java -Djava.library.path=lib SmithWatermanOracle
 */
public class SmithWatermanOracle {
    static final String BASES = "ACGT";
    static final byte SOFTCLIP = 9, INDEL = 10, LEADING_INDEL = 11, IGNORE = 12;

    static {
        System.loadLibrary("gkl_smithwaterman");
        IntelSmithWaterman.initNative();
    }

    public static void main(String[] args) {
        int cases = args.length > 0 ? Integer.parseInt(args[0]) : 500;
        long seed = args.length > 1 ? Long.parseLong(args[1]) : 17L;
        Random rnd = new Random(seed);
        int[][] params = {
                {200, -150, -260, -11},
                {10, -15, -33, -1},
                {3, -3, -5, -2},
        };
        byte[] strategies = {SOFTCLIP, INDEL, LEADING_INDEL, IGNORE};
        int mismatches = 0;
        for (int c = 0; c < cases; c++) {
            int refLen = 8 + rnd.nextInt(120);
            int altLen = 8 + rnd.nextInt(120);
            byte[] ref = random(rnd, refLen);
            byte[] alt = mutate(rnd, ref, altLen);
            int[] p = params[rnd.nextInt(params.length)];
            byte strategy = strategies[rnd.nextInt(strategies.length)];
            JavaResult want = JavaSw.align(ref, alt, p[0], p[1], p[2], p[3], strategy);
            byte[] cigarBuf = new byte[2 * Math.max(refLen, altLen)];
            int offset = IntelSmithWaterman.alignNative(ref, alt, cigarBuf, p[0], p[1], p[2], p[3], strategy);
            String haveCigar = new String(cigarBuf).trim();
            if (offset != want.offset || !haveCigar.equals(want.cigar)) {
                mismatches++;
                if (mismatches <= 8) {
                    System.out.printf("FAIL case=%d strategy=%d params=%s%n  ref=%s%n  alt=%s%n  java=%s@%d native=%s@%d%n",
                            c, strategy, Arrays.toString(p), new String(ref), new String(alt),
                            want.cigar, want.offset, haveCigar, offset);
                }
            }
        }
        IntelSmithWaterman.doneNative();
        System.out.printf("cases=%d mismatches=%d%n", cases, mismatches);
        if (mismatches != 0) {
            System.out.println("FAIL");
            System.exit(1);
        }
        System.out.println("OK");
    }

    static byte[] random(Random rnd, int n) {
        byte[] b = new byte[n];
        for (int i = 0; i < n; i++) b[i] = (byte) BASES.charAt(rnd.nextInt(4));
        return b;
    }

    static byte[] mutate(Random rnd, byte[] ref, int len) {
        byte[] b = new byte[len];
        int start = rnd.nextInt(Math.max(1, ref.length));
        for (int i = 0; i < len; i++) {
            byte x = ref[Math.min(ref.length - 1, start + i)];
            if (rnd.nextInt(20) == 0) x = (byte) BASES.charAt(rnd.nextInt(4));
            b[i] = x;
        }
        return b;
    }

    static final class JavaResult {
        final String cigar;
        final int offset;
        JavaResult(String cigar, int offset) { this.cigar = cigar; this.offset = offset; }
    }

    /** Standalone port of org.broadinstitute.hellbender.utils.smithwaterman.SmithWatermanJavaAligner. */
    static final class JavaSw {
        enum State { MATCH, INSERTION, DELETION, CLIP }

        static JavaResult align(byte[] reference, byte[] alternate, int match, int mismatch, int open, int extend, byte strategy) {
            if (strategy == SOFTCLIP || strategy == IGNORE) {
                int idx = lastIndexOf(reference, alternate);
                if (idx != -1) {
                    return new JavaResult(alternate.length + "M", idx);
                }
            }
            int n = reference.length + 1;
            int m = alternate.length + 1;
            int[][] sw = new int[n][m];
            int[][] btrack = new int[n][m];
            calculateMatrix(reference, alternate, sw, btrack, strategy, match, mismatch, open, extend);
            return calculateCigar(sw, btrack, strategy);
        }

        static int lastIndexOf(byte[] ref, byte[] alt) {
            outer:
            for (int i = ref.length - alt.length; i >= 0; i--) {
                for (int j = 0; j < alt.length; j++) if (ref[i + j] != alt[j]) continue outer;
                return i;
            }
            return -1;
        }

        static void calculateMatrix(byte[] reference, byte[] alternate, int[][] sw, int[][] btrack,
                                    byte strategy, int w_match, int w_mismatch, int w_open, int w_extend) {
            final int MATRIX_MIN_CUTOFF = (int) -1.0e8;
            final int lowInitValue = Integer.MIN_VALUE / 2;
            int[] best_gap_v = new int[sw[0].length + 1];
            Arrays.fill(best_gap_v, lowInitValue);
            int[] gap_size_v = new int[sw[0].length + 1];
            int[] best_gap_h = new int[sw.length + 1];
            Arrays.fill(best_gap_h, lowInitValue);
            int[] gap_size_h = new int[sw.length + 1];

            if (strategy == INDEL || strategy == LEADING_INDEL) {
                int[] topRow = sw[0];
                topRow[1] = w_open;
                int currentValue = w_open;
                for (int i = 2; i < topRow.length; i++) {
                    currentValue += w_extend;
                    topRow[i] = currentValue;
                }
                sw[1][0] = w_open;
                currentValue = w_open;
                for (int i = 2; i < sw.length; i++) {
                    currentValue += w_extend;
                    sw[i][0] = currentValue;
                }
            }

            int[] curRow = sw[0];
            for (int i = 1; i < sw.length; i++) {
                byte a_base = reference[i - 1];
                int[] lastRow = curRow;
                curRow = sw[i];
                int[] curBackTrackRow = btrack[i];
                for (int j = 1; j < curRow.length; j++) {
                    byte b_base = alternate[j - 1];
                    int step_diag = lastRow[j - 1] + (a_base == b_base ? w_match : w_mismatch);

                    int prev_gap = lastRow[j] + w_open;
                    best_gap_v[j] += w_extend;
                    if (prev_gap > best_gap_v[j]) {
                        best_gap_v[j] = prev_gap;
                        gap_size_v[j] = 1;
                    } else {
                        gap_size_v[j]++;
                    }
                    int step_down = best_gap_v[j];
                    int kd = gap_size_v[j];

                    prev_gap = curRow[j - 1] + w_open;
                    best_gap_h[i] += w_extend;
                    if (prev_gap > best_gap_h[i]) {
                        best_gap_h[i] = prev_gap;
                        gap_size_h[i] = 1;
                    } else {
                        gap_size_h[i]++;
                    }
                    int step_right = best_gap_h[i];
                    int ki = gap_size_h[i];

                    boolean diagHighestOrEqual = (step_diag >= step_down) && (step_diag >= step_right);
                    if (diagHighestOrEqual) {
                        curRow[j] = Math.max(MATRIX_MIN_CUTOFF, step_diag);
                        curBackTrackRow[j] = 0;
                    } else if (step_right >= step_down) {
                        curRow[j] = Math.max(MATRIX_MIN_CUTOFF, step_right);
                        curBackTrackRow[j] = -ki;
                    } else {
                        curRow[j] = Math.max(MATRIX_MIN_CUTOFF, step_down);
                        curBackTrackRow[j] = kd;
                    }
                }
            }
        }

        static JavaResult calculateCigar(int[][] sw, int[][] btrack, byte strategy) {
            int p1 = 0, p2 = 0;
            int refLength = sw.length - 1;
            int altLength = sw[0].length - 1;
            int maxscore = Integer.MIN_VALUE;
            int segment_length = 0;

            if (strategy == INDEL) {
                p1 = refLength;
                p2 = altLength;
            } else {
                p2 = altLength;
                for (int i = 1; i < sw.length; i++) {
                    int curScore = sw[i][altLength];
                    if (curScore >= maxscore) {
                        p1 = i;
                        maxscore = curScore;
                    }
                }
                if (strategy != LEADING_INDEL) {
                    int[] bottomRow = sw[refLength];
                    for (int j = 1; j < bottomRow.length; j++) {
                        int curScore = bottomRow[j];
                        if (curScore > maxscore ||
                                (curScore == maxscore && Math.abs(refLength - j) < Math.abs(p1 - p2))) {
                            p1 = refLength;
                            p2 = j;
                            maxscore = curScore;
                            segment_length = altLength - j;
                        }
                    }
                }
            }

            List<String> lce = new ArrayList<>();
            if (segment_length > 0 && strategy == SOFTCLIP) {
                lce.add(segment_length + "S");
                segment_length = 0;
            }

            State state = State.MATCH;
            do {
                int btr = btrack[p1][p2];
                State new_state;
                int step_length = 1;
                if (btr > 0) {
                    new_state = State.DELETION;
                    step_length = btr;
                } else if (btr < 0) {
                    new_state = State.INSERTION;
                    step_length = -btr;
                } else new_state = State.MATCH;

                switch (new_state) {
                    case MATCH: p1--; p2--; break;
                    case INSERTION: p2 -= step_length; break;
                    case DELETION: p1 -= step_length; break;
                    default: break;
                }

                if (new_state == state) segment_length += step_length;
                else {
                    if (segment_length > 0) lce.add(makeElement(state, segment_length));
                    segment_length = step_length;
                    state = new_state;
                }
            } while (p1 > 0 && p2 > 0);

            final int alignment_offset;
            if (strategy == SOFTCLIP) {
                lce.add(makeElement(state, segment_length));
                if (p2 > 0) lce.add(makeElement(State.CLIP, p2));
                alignment_offset = p1;
            } else if (strategy == IGNORE) {
                lce.add(makeElement(state, segment_length + p2));
                alignment_offset = p1 - p2;
            } else {
                lce.add(makeElement(state, segment_length));
                if (p1 > 0) lce.add(makeElement(State.DELETION, p1));
                else if (p2 > 0) lce.add(makeElement(State.INSERTION, p2));
                alignment_offset = 0;
            }
            Collections.reverse(lce);
            StringBuilder sb = new StringBuilder();
            for (String e : lce) sb.append(e);
            return new JavaResult(sb.toString(), alignment_offset);
        }

        static String makeElement(State state, int length) {
            char op = 'M';
            switch (state) {
                case MATCH: op = 'M'; break;
                case INSERTION: op = 'I'; break;
                case DELETION: op = 'D'; break;
                case CLIP: op = 'S'; break;
            }
            return length + "" + op;
        }
    }
}
