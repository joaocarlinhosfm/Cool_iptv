package com.vorta.tv;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Cofre de credenciais AES-256-GCM sobre AndroidKeyStore (VORTA v2.30.0).
 * Extraído de NativePlayerPlugin para isolamento de responsabilidades e null-safety.
 */
final class VortaKeyStore {

    private static final String TAG = "VORTA-KS";
    private static final String KEYSTORE_ALIAS = "vorta_cred_aes_gcm_v1";
    private static final String SECURE_PREFS_NAME = "vorta_secure_creds";

    private VortaKeyStore() {}

    private static SecretKey getOrCreateAesKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEYSTORE_ALIAS)) {
            return (SecretKey) ks.getKey(KEYSTORE_ALIAS, null);
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build();
        kg.init(spec);
        return kg.generateKey();
    }

    static boolean setSecret(Context context, String key, String value) throws Exception {
        if (context == null || key == null || key.trim().isEmpty()) {
            return false;
        }
        SecretKey secretKey = getOrCreateAesKey();
        if (secretKey == null) {
            return false;
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, secretKey);
        byte[] iv = cipher.getIV();
        byte[] encrypted = cipher.doFinal((value != null ? value : "").getBytes(StandardCharsets.UTF_8));
        String payload = Base64.encodeToString(iv, Base64.NO_WRAP)
            + ":"
            + Base64.encodeToString(encrypted, Base64.NO_WRAP);

        SharedPreferences prefs = context.getApplicationContext()
            .getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(key.trim(), payload).apply();
        return true;
    }

    static String getSecret(Context context, String key) {
        if (context == null || key == null || key.trim().isEmpty()) {
            return "";
        }
        try {
            SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
            String payload = prefs.getString(key.trim(), "");
            if (payload == null || payload.isEmpty() || !payload.contains(":")) {
                return "";
            }
            String[] parts = payload.split(":", 2);
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] encrypted = Base64.decode(parts[1], Base64.NO_WRAP);
            SecretKey secretKey = getOrCreateAesKey();
            if (secretKey == null) {
                return "";
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
        } catch (Exception e) {
            Log.w(TAG, "KeyStore decrypt failed for key=" + key, e);
            return "";
        }
    }

    static void deleteSecret(Context context, String key) {
        if (context == null || key == null || key.trim().isEmpty()) {
            return;
        }
        SharedPreferences prefs = context.getApplicationContext()
            .getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().remove(key.trim()).apply();
    }
}
