# SPDX-FileCopyrightText: 2026 VisorCraft LLC
# SPDX-License-Identifier: GPL-3.0-only

-keep class org.visorcraft.caishen.mobile.MainActivity {
  public static boolean isCurrentActivityForeground();
  public static boolean enableFlagSecureStatic();
  public static byte[] unwrapKeychainDekStatic(java.lang.String, byte[]);
}

-keep class org.visorcraft.caishen.mobile.KeychainAuthHelper {
  public <methods>;
}
