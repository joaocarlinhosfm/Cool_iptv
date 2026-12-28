import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function assertPatched(condition, message) {
  if (!condition) {
    console.error('ERRO DE PATCH:', message);
    process.exit(1);
  }
}

const rootDir = path.join(__dirname, '..');
const tplDir = path.join(__dirname, 'native-templates');
const assetsDir = path.join(__dirname, 'native-assets');
const androidRoot = path.join(rootDir, 'android');
const androidAppRoot = path.join(androidRoot, 'app');
const androidMainDir = path.join(androidAppRoot, 'src', 'main');
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
const rootGradlePath = path.join(androidRoot, 'build.gradle');
const variablesGradlePath = path.join(androidRoot, 'variables.gradle');
const appGradlePath = path.join(androidAppRoot, 'build.gradle');
const javaPkgDir = path.join(androidMainDir, 'java', 'com', 'vorta', 'tv');
const resDir = path.join(androidMainDir, 'res');
const resLayoutDir = path.join(resDir, 'layout');
const resDrawableDir = path.join(resDir, 'drawable');
const resValuesDir = path.join(resDir, 'values');

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml não encontrado em:', manifestPath);
  process.exit(1);
}

// 1. Patch android/build.gradle e subprojetos Capacitor (Espelho Google do Maven Central para evitar HTTP 429)
const gcsMirror = 'https://maven-central.storage-download.googleapis.com/maven2/';
const gradleMirrorTargets = [
  rootGradlePath,
  path.join(androidRoot, 'capacitor-cordova-android-plugins', 'build.gradle'),
  path.join(rootDir, 'node_modules', '@capacitor', 'android', 'capacitor', 'build.gradle'),
  path.join(rootDir, 'node_modules', '@capacitor', 'app', 'android', 'build.gradle')
];
for (const targetGradle of gradleMirrorTargets) {
  if (fs.existsSync(targetGradle)) {
    let gSrc = fs.readFileSync(targetGradle, 'utf8');
    if (!gSrc.includes(gcsMirror)) {
      gSrc = gSrc.replace(
        /mavenCentral\(\)/g,
        `maven { url "${gcsMirror}" }\n        mavenCentral()`
      );
      fs.writeFileSync(targetGradle, gSrc, 'utf8');
    }
  }
}

// 1b. Garantir minSdkVersion >= 24 e compileSdkVersion >= 35 em android/variables.gradle (requisitos de WireGuard e Media3 1.9.2)
const REQUIRED_MIN_SDK = 24;
const REQUIRED_COMPILE_SDK = 35;
if (fs.existsSync(variablesGradlePath)) {
  let varsGradle = fs.readFileSync(variablesGradlePath, 'utf8');
  const minSdkMatch = varsGradle.match(/minSdkVersion\s*=\s*(\d+)/);
  assertPatched(Boolean(minSdkMatch), 'minSdkVersion não encontrado em android/variables.gradle.');
  const currentMinSdk = parseInt(minSdkMatch[1], 10);
  let varsChanged = false;
  if (currentMinSdk < REQUIRED_MIN_SDK) {
    varsGradle = varsGradle.replace(/minSdkVersion\s*=\s*\d+/, `minSdkVersion = ${REQUIRED_MIN_SDK}`);
    varsChanged = true;
    console.log(`minSdkVersion atualizado de ${currentMinSdk} para ${REQUIRED_MIN_SDK} em android/variables.gradle.`);
  }
  const compileSdkMatch = varsGradle.match(/compileSdkVersion\s*=\s*(\d+)/);
  if (compileSdkMatch) {
    const currentCompileSdk = parseInt(compileSdkMatch[1], 10);
    if (currentCompileSdk < REQUIRED_COMPILE_SDK) {
      varsGradle = varsGradle.replace(/compileSdkVersion\s*=\s*\d+/, `compileSdkVersion = ${REQUIRED_COMPILE_SDK}`);
      varsChanged = true;
      console.log(`compileSdkVersion atualizado de ${currentCompileSdk} para ${REQUIRED_COMPILE_SDK} em android/variables.gradle.`);
    }
  }
  if (varsChanged) {
    fs.writeFileSync(variablesGradlePath, varsGradle, 'utf8');
  }
}

const gradlePropsPath = path.join(androidRoot, 'gradle.properties');
if (fs.existsSync(gradlePropsPath)) {
  let gradleProps = fs.readFileSync(gradlePropsPath, 'utf8');
  if (!gradleProps.includes('android.suppressUnsupportedCompileSdk')) {
    gradleProps = `${gradleProps.trimEnd()}\nandroid.suppressUnsupportedCompileSdk=35\n`;
    fs.writeFileSync(gradlePropsPath, gradleProps, 'utf8');
  }
}

// 2. Patch AndroidManifest.xml (HTTP cleartext + Banner Android TV + ExoPlayerActivity)
let manifest = fs.readFileSync(manifestPath, 'utf8');

if (/android:allowBackup="[^"]*"/.test(manifest)) {
  manifest = manifest.replace(/android:allowBackup="[^"]*"/, 'android:allowBackup="false"');
} else {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:allowBackup="false"'
  );
}

if (/android:fullBackupContent="[^"]*"/.test(manifest)) {
  manifest = manifest.replace(/android:fullBackupContent="[^"]*"/, 'android:fullBackupContent="false"');
} else {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:fullBackupContent="false"'
  );
}

if (!manifest.includes('android:usesCleartextTraffic')) {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:usesCleartextTraffic="true"'
  );
}

if (!manifest.includes('android:largeHeap')) {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:largeHeap="true"'
  );
}

if (manifest.includes('android:banner=')) {
  manifest = manifest.replace(/android:banner="[^"]*"/, 'android:banner="@drawable/tv_banner"');
} else {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:banner="@drawable/tv_banner"'
  );
}

if (!manifest.includes('REQUEST_INSTALL_PACKAGES')) {
  manifest = manifest.replace(
    '<application',
    '    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n\n    <application'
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

if (!manifest.includes('ExoPlayerActivity')) {
  const activityDecl = `        <activity
            android:name=".ExoPlayerActivity"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|locale|layoutDirection|fontScale|screenLayout|density|uiMode"
            android:exported="false"
            android:launchMode="singleTop"
            android:resizeableActivity="true"
            android:supportsPictureInPicture="true"
            android:theme="@style/Theme.AppCompat.NoActionBar" />
    </application>`;
  manifest = manifest.replace('</application>', activityDecl);
}

fs.writeFileSync(manifestPath, manifest, 'utf8');

// 3. Patch android/app/build.gradle (Core Library Desugaring + Media3 1.3.1 + FFmpeg 1.3.1+2)
if (!fs.existsSync(appGradlePath)) {
  console.error('android/app/build.gradle não encontrado em:', appGradlePath);
  process.exit(1);
}

let gradle = fs.readFileSync(appGradlePath, 'utf8');

// 3a. Atualizar versionCode (automático por build) e versionName (de package.json)
const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const appVersionName = pkgJson.version || '3.7.0';
const runNum = parseInt(process.env.GITHUB_RUN_NUMBER || '1', 10);
const appVersionCode = 100 + (Number.isFinite(runNum) && runNum > 0 ? runNum : 1);

assertPatched(/versionCode\s+\d+/.test(gradle), 'versionCode não encontrado em android/app/build.gradle.');
gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${appVersionCode}`);
assertPatched(/versionName\s+"[^"]*"/.test(gradle), 'versionName não encontrado em android/app/build.gradle.');
gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${appVersionName}"`);
console.log(`Versão Android definida: ${appVersionName} (versionCode ${appVersionCode})`);

gradle = gradle.replace(/(minSdk(?:Version)?\s+)(\d+)/g, (full, prefix, numStr) => {
  const n = parseInt(numStr, 10);
  return Number.isFinite(n) && n < REQUIRED_MIN_SDK ? `${prefix}${REQUIRED_MIN_SDK}` : full;
});

// 3b. Assinatura fixa persistente (Release + Debug) sem passwords hardcoded
const keystorePath = path.join(androidAppRoot, 'vorta.keystore');
if (fs.existsSync(keystorePath) && !gradle.includes('vortaFixed')) {
  const signingBlock = `signingConfigs {
        vortaFixed {
            storeFile file("vorta.keystore")
            storePassword System.getenv("VORTA_KEYSTORE_PASSWORD")
            keyAlias System.getenv("VORTA_KEY_ALIAS")
            keyPassword System.getenv("VORTA_KEY_PASSWORD")
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.vortaFixed
        }`;
  const beforeSig = gradle;
  gradle = gradle.replace(/buildTypes\s*\{/, signingBlock);
  assertPatched(gradle !== beforeSig, 'Bloco buildTypes { não encontrado em android/app/build.gradle.');

  const beforeRel = gradle;
  gradle = gradle.replace(/release\s*\{/, `release {
            signingConfig signingConfigs.vortaFixed`);
  assertPatched(gradle !== beforeRel, 'Bloco release { não encontrado em android/app/build.gradle.');
  console.log('Assinatura fixa VORTA ativada em release/debug em android/app/build.gradle.');
}

if (!gradle.includes('coreLibraryDesugaringEnabled')) {
  gradle = gradle.replace(
    /^android\s*\{/m,
    `android {
    compileOptions {
        coreLibraryDesugaringEnabled true
        sourceCompatibility JavaVersion.VERSION_17
        targetCompatibility JavaVersion.VERSION_17
    }`
  );
}

if (!gradle.includes('androidx.media3:media3-exoplayer')) {
  const media3Deps = `dependencies {
    coreLibraryDesugaring "com.android.tools:desugar_jdk_libs:2.0.4"
    // Media3 (ExoPlayer 1.9.2) + RTSP + Extensão FFmpeg Áudio (AC3, EAC3, DTS, TrueHD, MP2)
    implementation "androidx.media3:media3-exoplayer:1.9.2"
    implementation "androidx.media3:media3-exoplayer-hls:1.9.2"
    implementation "androidx.media3:media3-exoplayer-dash:1.9.2"
    implementation "androidx.media3:media3-exoplayer-rtsp:1.9.2"
    implementation "androidx.media3:media3-ui:1.9.2"
    implementation "androidx.media3:media3-datasource-okhttp:1.9.2"
    implementation "org.jellyfin.media3:media3-ffmpeg-decoder:1.9.0+1"
    // Cliente HTTP + DNS Cloudflare 1.1.1.1 (DoH) + WireGuard nativo
    implementation "com.squareup.okhttp3:okhttp:4.12.0"
    implementation "com.squareup.okhttp3:okhttp-dnsoverhttps:4.12.0"
    implementation "com.wireguard.android:tunnel:1.0.20260102"`;

  gradle = gradle.replace('dependencies {', media3Deps);
} else {
  gradle = gradle
    .replace(/androidx\.media3:(media3-[a-z-]+):1\.3\.1/g, 'androidx.media3:$1:1.9.2')
    .replace(/org\.jellyfin\.media3:media3-ffmpeg-decoder:1\.3\.1\+2/g, 'org.jellyfin.media3:media3-ffmpeg-decoder:1.9.0+1');
  if (!gradle.includes('androidx.media3:media3-exoplayer-rtsp')) {
    gradle = gradle.replace(
      'implementation "androidx.media3:media3-exoplayer-dash:1.9.2"',
      'implementation "androidx.media3:media3-exoplayer-dash:1.9.2"\n    implementation "androidx.media3:media3-exoplayer-rtsp:1.9.2"'
    );
  }
}

if (!gradle.includes('okhttp-dnsoverhttps')) {
  gradle = gradle.replace(
    'dependencies {',
    `dependencies {
    implementation "androidx.media3:media3-datasource-okhttp:1.9.2"
    implementation "com.squareup.okhttp3:okhttp:4.12.0"
    implementation "com.squareup.okhttp3:okhttp-dnsoverhttps:4.12.0"`
  );
}

if (!gradle.includes('com.wireguard.android:tunnel')) {
  gradle = gradle.replace(
    'dependencies {',
    `dependencies {
    implementation "com.wireguard.android:tunnel:1.0.20260102"`
  );
}

fs.writeFileSync(appGradlePath, gradle, 'utf8');

// 4. Copiar layouts, drawables, cores e classes Java VORTA
fs.mkdirSync(javaPkgDir, { recursive: true });
fs.mkdirSync(resLayoutDir, { recursive: true });
fs.mkdirSync(resDrawableDir, { recursive: true });
fs.mkdirSync(resValuesDir, { recursive: true });

for (const drawableXml of [
  'vorta_btn_bg.xml',
  'vorta_btn_primary_bg.xml',
  'vorta_transport_btn_bg.xml',
  'vorta_action_flat_bg.xml',
  'vorta_rail_track.xml',
  'vorta_rail_fill.xml',
  'vorta_seekbar_progress.xml',
  'vorta_seekbar_thumb.xml',
  'vorta_glass_dock.xml',
  'vorta_live_pill.xml',
  'vorta_live_chip_bg.xml',
  'vorta_osd_top.xml',
  'vorta_osd_bottom.xml',
  'ic_vorta_back.xml',
  'ic_vorta_close.xml',
  'ic_vorta_list.xml',
  'ic_vorta_settings.xml',
  'ic_vorta_lock.xml',
  'ic_vorta_unlock.xml',
  'ic_vorta_aspect.xml',
  'ic_vorta_sun.xml',
  'ic_vorta_volume.xml',
  'ic_vorta_skip_prev.xml',
  'ic_vorta_skip_next.xml',
  'ic_vorta_pause.xml',
  'ic_vorta_pip.xml',
  'ic_vorta_play.xml',
  'ic_vorta_star.xml',
  'ic_vorta_star_filled.xml',
  'ic_vorta_swap.xml',
  'vorta_sheet_row_bg.xml',
  'vorta_sheet_row_active_bg.xml',
  'vorta_scrub_card_bg.xml'
]) {
  fs.copyFileSync(path.join(tplDir, drawableXml), path.join(resDrawableDir, drawableXml));
}

for (const layoutXml of [
  'activity_exo_player.xml',
  'item_drawer_channel.xml',
  'item_sheet_row.xml'
]) {
  fs.copyFileSync(path.join(tplDir, layoutXml), path.join(resLayoutDir, layoutXml));
}

// 4b. Patch styles.xml para fundo Broadcast Nórdico #0E0E10 no arranque (sem flash branco)
const stylesPath = path.join(resValuesDir, 'styles.xml');
if (fs.existsSync(stylesPath)) {
  let stylesXml = fs.readFileSync(stylesPath, 'utf8');
  if (!stylesXml.includes('#0E0E10')) {
    stylesXml = stylesXml.replace(
      /<style name="AppTheme\.NoActionBar"[^>]*>/,
      `$&
        <item name="android:windowBackground">#0E0E10</item>
        <item name="android:statusBarColor">@android:color/transparent</item>
        <item name="android:navigationBarColor">@android:color/transparent</item>
        <item name="android:windowDrawsSystemBarBackgrounds">true</item>
        <item name="android:windowLayoutInDisplayCutoutMode">shortEdges</item>`
    );
    fs.writeFileSync(stylesPath, stylesXml, 'utf8');
  }
}

// 4c. Garantir acesso ao diretório de cache no FileProvider para atualizações OTA
const resXmlDir = path.join(resDir, 'xml');
const filePathsXml = path.join(resXmlDir, 'file_paths.xml');
fs.mkdirSync(resXmlDir, { recursive: true });
if (fs.existsSync(filePathsXml)) {
  let fp = fs.readFileSync(filePathsXml, 'utf8');
  if (!fp.includes('vorta_updates')) {
    fp = fp.replace('</paths>', '    <cache-path name="vorta_updates" path="." />\n</paths>');
    fs.writeFileSync(filePathsXml, fp, 'utf8');
  }
} else {
  fs.writeFileSync(
    filePathsXml,
    '<?xml version="1.0" encoding="utf-8"?>\n<paths>\n    <cache-path name="vorta_updates" path="." />\n</paths>\n',
    'utf8'
  );
}

fs.copyFileSync(
  path.join(tplDir, 'ic_launcher_background.xml'),
  path.join(resValuesDir, 'ic_launcher_background.xml')
);

// Resolver repositório GitHub esperado para fixar a allowlist OTA no APK nativo
let expectedOtaRepo = String(process.env.GITHUB_REPOSITORY || '').trim();
if (!expectedOtaRepo) {
  try {
    const otaCfgSrc = fs.readFileSync(path.join(rootDir, 'www', 'js', 'core', 'ota-config.js'), 'utf8');
    const mRepo = otaCfgSrc.match(/"?repo"?\s*:\s*['"]([^'"]+)['"]/);
    if (mRepo && mRepo[1]) expectedOtaRepo = mRepo[1].trim();
  } catch {}
}

for (const javaFile of [
  'AntiDpiSocketFactory.java',
  'VortaHttpClient.java',
  'VortaWireGuardManager.java',
  'VortaKeyStore.java',
  'VortaOtaManager.java',
  'VortaAudioDelayProcessor.java',
  'PlayerSession.java',
  'PlayerEngineHelper.java',
  'PlayerAdapters.java',
  'PlayerGestureController.java',
  'PlayerPipHelper.java',
  'PlayerTrackDiagnostics.java',
  'PlayerOverlayController.java',
  'TvPreviewOverlay.java',
  'ExoPlayerActivity.java',
  'NativePlayerPlugin.java',
  'MainActivity.java'
]) {
  const dstPath = path.join(javaPkgDir, javaFile);
  if (javaFile === 'VortaOtaManager.java') {
    let javaSrc = fs.readFileSync(path.join(tplDir, javaFile), 'utf8');
    const safeRepo = expectedOtaRepo.replace(/[^a-zA-Z0-9._/-]/g, '');
    javaSrc = javaSrc.replace('__VORTA_EXPECTED_OTA_REPO__', safeRepo);
    fs.writeFileSync(dstPath, javaSrc, 'utf8');
  } else {
    fs.copyFileSync(path.join(tplDir, javaFile), dstPath);
  }
}

// 5. Copiar ícones VORTA e banner Android TV
if (fs.existsSync(path.join(assetsDir, 'tv_banner.png'))) {
  fs.copyFileSync(path.join(assetsDir, 'tv_banner.png'), path.join(resDrawableDir, 'tv_banner.png'));
}

for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
  const srcMipmap = path.join(assetsDir, `mipmap-${density}`);
  const dstMipmap = path.join(resDir, `mipmap-${density}`);
  if (!fs.existsSync(srcMipmap)) continue;
  fs.mkdirSync(dstMipmap, { recursive: true });
  for (const iconFile of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
    const src = path.join(srcMipmap, iconFile);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(dstMipmap, iconFile));
    }
  }
}

// 6. Endurecer CSP no bundle Android (remover https://cdn.jsdelivr.net de script-src no APK nativo)
const androidIndexHtml = path.join(androidMainDir, 'assets', 'public', 'index.html');
if (fs.existsSync(androidIndexHtml)) {
  const rawHtml = fs.readFileSync(androidIndexHtml, 'utf8');
  const hardenedHtml = rawHtml.replace(
    /script-src\s+'self'\s+https:\/\/cdn\.jsdelivr\.net/g,
    "script-src 'self'"
  );
  if (hardenedHtml !== rawHtml) {
    fs.writeFileSync(androidIndexHtml, hardenedHtml, 'utf8');
  }
}

console.log('VORTA Android configurado com sucesso: Identidade, Banner TV, allowBackup=false, CSP estrita, Desugaring e Media3 + FFmpeg.');
