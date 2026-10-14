package com.intel.gkl.smithwaterman;

/**
 * Minimal stand-in for GKL's IntelSmithWaterman used only by SmithWatermanOracle.
 * GATK loads the real class from its jar; the native symbols this class declares
 * match libgkl_smithwaterman.so.
 */
public class IntelSmithWaterman {
    public static native void initNative();
    public static native int alignNative(byte[] ref, byte[] alt, byte[] cigar, int match, int mismatch, int open, int extend, byte strategy);
    public static native void doneNative();
}
