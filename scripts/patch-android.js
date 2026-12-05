const fs = require('fs');
const path = require('path');

const rootDir = path.join(__dirname, '..');
const tplDir = path.join(__dirname, 'native-templates');
const androidRoot = path.join(rootDir, 'android');
const androidAppRoot = path.join(androidRoot, 'app');
const androidMainDir = path.join(androidAppRoot, 'src', 'main');
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
const rootGradlePath = path.join(androidRoot, 'build.gradle');
const appGradlePath = path.join(androidAppRoot, 'build.gradle');
const javaPkgDir = path.join(androidMainDir, 'java', 'com', 'iptvplayer', 'app');
const resLayoutDir = path.join(androidMainDir, 'res', 'layout');
const resDrawableDir = path.join(androidMainDir, 'res', 'drawable');

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml não encontrado em:', manifestPath);
  process.exit(1);
}

// 1. Patch android/build.gradle (Espelho Google do Maven Central para evitar HTTP 429)
if (fs.existsSync(rootGradlePath)) {
  let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
  const gcsMirror = 'https://maven-central.storage-download.googleapis.com/maven2/';
  if (!rootGradle.includes(gcsMirror)) {
    rootGradle = rootGradle.replace(
      /mavenCentral\(\)/g,
      `maven { url "${gcsMirror}" }\n        mavenCentral()`
    );
    fs.writeFileSync(rootGradlePath, rootGradle, 'utf8');
  }
}

// 2. Patch AndroidManifest.xml (HTTP cleartext + Android TV Leanback + ExoPlayerActivity)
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

if (!manifest.includes('ExoPlayerActivity')) {
  const activityDecl = `        <activity
            android:name=".ExoPlayerActivity"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|locale|layoutDirection|fontScale|screenLayout|density|uiMode"
            android:exported="false"
            android:launchMode="singleTop"
            android:theme="@style/Theme.AppCompat.NoActionBar" />
    </application>`;
  manifest = manifest.replace('</application>', activityDecl);
}

fs.writeFileSync(manifestPath, manifest, 'utf8');

// 3. Patch android/app/build.gradle (Core Library Desugaring + Media3 + FFmpeg Áudio)
if (!fs.existsSync(appGradlePath)) {
  console.error('android/app/build.gradle não encontrado em:', appGradlePath);
  process.exit(1);
}

let gradle = fs.readFileSync(appGradlePath, 'utf8');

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
    // Media3 (ExoPlayer) + Extensão FFmpeg Áudio (AC3, EAC3, DTS, MP2)
    implementation "androidx.media3:media3-exoplayer:1.3.1"
    implementation "androidx.media3:media3-exoplayer-hls:1.3.1"
    implementation "androidx.media3:media3-exoplayer-dash:1.3.1"
    implementation "androidx.media3:media3-ui:1.3.1"
    implementation "org.jellyfin.media3:media3-ffmpeg-decoder:1.3.1+2"`;

  gradle = gradle.replace('dependencies {', media3Deps);
}

fs.writeFileSync(appGradlePath, gradle, 'utf8');

// 4. Copiar recursos XML e classes Java do motor nativo
fs.mkdirSync(javaPkgDir, { recursive: true });
fs.mkdirSync(resLayoutDir, { recursive: true });
fs.mkdirSync(resDrawableDir, { recursive: true });

fs.copyFileSync(
  path.join(tplDir, 'iptv_btn_bg.xml'),
  path.join(resDrawableDir, 'iptv_btn_bg.xml')
);
fs.copyFileSync(
  path.join(tplDir, 'activity_exo_player.xml'),
  path.join(resLayoutDir, 'activity_exo_player.xml')
);

for (const javaFile of [
  'PlayerSession.java',
  'ExoPlayerActivity.java',
  'NativePlayerPlugin.java',
  'MainActivity.java'
]) {
  fs.copyFileSync(path.join(tplDir, javaFile), path.join(javaPkgDir, javaFile));
}

console.log('Android atualizado com sucesso: Desugaring + Espelho Maven + HTTP + TV + Media3 + FFmpeg.');
