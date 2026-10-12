import java.io.File;
import java.util.Random;
import org.broadinstitute.gatk.nativebindings.pairhmm.HaplotypeDataHolder;
import org.broadinstitute.gatk.nativebindings.pairhmm.PairHMMNativeArguments;
import org.broadinstitute.gatk.nativebindings.pairhmm.ReadDataHolder;
import org.broadinstitute.hellbender.utils.pairhmm.LoglessPairHMM;
import com.intel.gkl.pairhmm.IntelPairHmm;

/**
 * Compares the native aarch64 PairHMM with GATK's own Java LoglessPairHMM on random reads and
 * haplotypes, through the same IntelPairHmm binding GATK uses. Prints the worst absolute and
 * relative difference of the log10 likelihoods and exits non-zero above the tolerance.
 *
 * Run with USE_LIBRARY_PATH pointing at the directory holding libgkl_pairhmm.so.
 */
public class PairHmmOracle {
    static final String BASES = "ACGT";

    /** Exposes the padded lengths GATK's computeLog10Likelihoods sets before each pair. */
    static final class OracleHmm extends LoglessPairHMM {
        void pad(int readLen, int hapLen) {
            paddedReadLength = readLen + 1;
            paddedHaplotypeLength = hapLen + 1;
        }
    }

    public static void main(String[] args) throws Exception {
        int cases = args.length > 0 ? Integer.parseInt(args[0]) : 300;
        long seed = args.length > 1 ? Long.parseLong(args[1]) : 17L;
        double tol = args.length > 2 ? Double.parseDouble(args[2]) : 1e-9;
        Random rnd = new Random(seed);

        IntelPairHmm nat = new IntelPairHmm();
        if (!nat.load(null)) throw new IllegalStateException("native PairHMM did not load");
        PairHMMNativeArguments a = new PairHMMNativeArguments();
        a.maxNumberOfThreads = 1;
        a.useDoublePrecision = true;
        nat.initialize(a);

        double worstAbs = 0, worstRel = 0;
        long cells = 0;
        long javaNs = 0, nativeNs = 0;
        for (int c = 0; c < cases; c++) {
            int nReads = 1 + rnd.nextInt(8);
            int nHaps = 1 + rnd.nextInt(4);
            int hapLen = 20 + rnd.nextInt(180);
            byte[] ref = random(rnd, hapLen);
            ReadDataHolder[] reads = new ReadDataHolder[nReads];
            for (int r = 0; r < nReads; r++) {
                int len = 10 + rnd.nextInt(Math.min(150, hapLen));
                reads[r] = read(rnd, ref, len);
            }
            HaplotypeDataHolder[] haps = new HaplotypeDataHolder[nHaps];
            for (int h = 0; h < nHaps; h++) {
                HaplotypeDataHolder hd = new HaplotypeDataHolder();
                byte[] b = ref.clone();
                int edits = rnd.nextInt(4);
                for (int e = 0; e < edits; e++) b[rnd.nextInt(b.length)] = (byte) BASES.charAt(rnd.nextInt(4));
                if (rnd.nextInt(10) == 0) b[rnd.nextInt(b.length)] = (byte) 'N';
                hd.haplotypeBases = b;
                haps[h] = hd;
            }
            double[] got = new double[nReads * nHaps];
            long t0 = System.nanoTime();
            nat.computeLikelihoods(reads, haps, got);
            nativeNs += System.nanoTime() - t0;

            OracleHmm java = new OracleHmm();
            int maxRead = 0;
            for (ReadDataHolder r : reads) maxRead = Math.max(maxRead, r.readBases.length);
            int maxHap = 0;
            for (HaplotypeDataHolder h : haps) maxHap = Math.max(maxHap, h.haplotypeBases.length);
            java.initialize(maxRead, maxHap);
            for (int r = 0; r < nReads; r++) {
                for (int h = 0; h < nHaps; h++) {
                    ReadDataHolder rd = reads[r];
                    // computeLog10Likelihoods sets the padded lengths per pair before the sub-compute call
                    java.pad(rd.readBases.length, haps[h].haplotypeBases.length);
                    long t1 = System.nanoTime();
                    double want = java.subComputeReadLikelihoodGivenHaplotypeLog10(
                            haps[h].haplotypeBases, rd.readBases, rd.readQuals, rd.insertionGOP, rd.deletionGOP, rd.overallGCP,
                            0, true, 0);
                    javaNs += System.nanoTime() - t1;
                    double have = got[r * nHaps + h];
                    if (c < 2 && r < 2 && h < 2) {
                        System.out.printf("  case %d read %d hap %d: java=%.12g native=%.12g%n", c, r, h, want, have);
                    }
                    double abs = Math.abs(want - have);
                    double rel = abs / Math.max(1e-300, Math.abs(want));
                    worstAbs = Math.max(worstAbs, abs);
                    worstRel = Math.max(worstRel, rel);
                    cells += (long) rd.readBases.length * haps[h].haplotypeBases.length;
                }
            }
        }
        System.out.printf("cases=%d cells=%d worstAbs=%.3e worstRel=%.3e java=%.3fs native=%.3fs speedup=%.2fx%n", cases, cells,
                worstAbs, worstRel, javaNs / 1e9, nativeNs / 1e9, (double) javaNs / Math.max(1, nativeNs));
        if (worstAbs > tol) {
            System.out.println("FAIL: difference above tolerance " + tol);
            System.exit(1);
        }
        System.out.println("OK");
    }

    static byte[] random(Random rnd, int n) {
        byte[] b = new byte[n];
        for (int i = 0; i < n; i++) b[i] = (byte) BASES.charAt(rnd.nextInt(4));
        return b;
    }

    static ReadDataHolder read(Random rnd, byte[] ref, int len) {
        ReadDataHolder r = new ReadDataHolder();
        int start = rnd.nextInt(Math.max(1, ref.length - len + 1));
        r.readBases = new byte[len];
        r.readQuals = new byte[len];
        r.insertionGOP = new byte[len];
        r.deletionGOP = new byte[len];
        r.overallGCP = new byte[len];
        for (int i = 0; i < len; i++) {
            byte b = ref[Math.min(ref.length - 1, start + i)];
            if (rnd.nextInt(50) == 0) b = (byte) BASES.charAt(rnd.nextInt(4));
            if (rnd.nextInt(200) == 0) b = (byte) 'N';
            r.readBases[i] = b;
            r.readQuals[i] = (byte) (6 + rnd.nextInt(55));
            r.insertionGOP[i] = (byte) (30 + rnd.nextInt(20));
            r.deletionGOP[i] = (byte) (30 + rnd.nextInt(20));
            r.overallGCP[i] = 10;
        }
        return r;
    }
}
