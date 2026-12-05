const fs = require('fs');
const path = require('path');

const androidAppDir = path.join(__dirname, '..', 'android', 'app', 'src', 'main');
const manifestPath = path.join(androidAppDir, 'AndroidManifest.xml');
const javaPkgDir = path.join(androidAppDir, 'java', 'com', 'iptvplayer', 'app');

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml não encontrado em:', manifestPath);
  process.exit(1);
}

// 1. Patch AndroidManifest.xml (Cleartext HTTP + Android TV Leanback)
let manifest = fs.readFileSync(manifestPath, 'utf8');

if (!manifest.includes('android:usesCleartextTraffic')) {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:usesCleartextTraffic="true"'
  );
}

if (!manifest.includes('android:banner')) {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:banner="@mipmap/ic_launcher"'
  );
}

const tvFeatures = [
  '    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />',
  '    <uses-feature android:name="android.software.leanback" android:required="false" />'
];

for (const feature of tvFeatures) {
  if (!manifest.includes(feature.trim())) {
    manifest = manifest.replace('<application', `${feature}\n\n    <application`);
  }
}

const leanbackCategory = '<category android:name="android.intent.category.LEANBACK_LAUNCHER" />';
if (!manifest.includes('LEANBACK_LAUNCHER')) {
  manifest = manifest.replace(
    '<category android:name="android.intent.category.LAUNCHER" />',
    `<category android:name="android.intent.category.LAUNCHER" />\n                ${leanbackCategory}`
  );
}

fs.writeFileSync(manifestPath, manifest, 'utf8');

// 2. Criar plugin nativo leve (Leitor Externo + Keep Awake + Ecrã Inteiro / Orientação)
fs.mkdirSync(javaPkgDir, { recursive: true });

const nativePlayerJava = `package com.iptvplayer.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.net.Uri;
import android.view.View;
import android.view.WindowManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "");

        if (url == null || url.trim().isEmpty()) {
            call.reject("URL do stream em falta.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível.");
            return;
        }

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(Uri.parse(url), "video/*");
            if (title != null && !title.isEmpty()) {
                intent.putExtra("title", title);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(intent, "Abrir stream com");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Nenhum leitor externo disponível: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setKeepAwake(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            if (enabled) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setFullscreen(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        final boolean landscape = Boolean.TRUE.equals(call.getBoolean("landscape", false));
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            View decorView = activity.getWindow().getDecorView();
            if (enabled) {
                decorView.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                );
                if (landscape) {
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                }
            } else {
                decorView.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            }
            call.resolve();
        });
    }
}
`;

fs.writeFileSync(path.join(javaPkgDir, 'NativePlayerPlugin.java'), nativePlayerJava, 'utf8');

// 3. Registar NativePlayerPlugin na MainActivity
const mainActivityJava = `package com.iptvplayer.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativePlayerPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`;

fs.writeFileSync(path.join(javaPkgDir, 'MainActivity.java'), mainActivityJava, 'utf8');

console.log('AndroidManifest.xml, NativePlayerPlugin e MainActivity atualizados com sucesso.');
