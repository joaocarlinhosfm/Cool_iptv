const fs = require('fs');
const path = require('path');

const manifestPath = path.join(
  __dirname,
  '..',
  'android',
  'app',
  'src',
  'main',
  'AndroidManifest.xml'
);

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml não encontrado em:', manifestPath);
  process.exit(1);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');

// 1. Permitir tráfego HTTP (cleartext) para servidores IPTV sem SSL
if (!manifest.includes('android:usesCleartextTraffic')) {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:usesCleartextTraffic="true"'
  );
}

// 2. Banner de fallback para o launcher Android TV
if (!manifest.includes('android:banner')) {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:banner="@mipmap/ic_launcher"'
  );
}

// 3. Tornar touchscreen e leanback opcionais (compatível com telemóvel e TV)
const tvFeatures = [
  '    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />',
  '    <uses-feature android:name="android.software.leanback" android:required="false" />'
];

for (const feature of tvFeatures) {
  if (!manifest.includes(feature.trim())) {
    manifest = manifest.replace('<application', `${feature}\n\n    <application`);
  }
}

// 4. Registar no launcher de Android TV (LEANBACK_LAUNCHER)
const leanbackCategory = '<category android:name="android.intent.category.LEANBACK_LAUNCHER" />';
if (!manifest.includes('LEANBACK_LAUNCHER')) {
  manifest = manifest.replace(
    '<category android:name="android.intent.category.LAUNCHER" />',
    `<category android:name="android.intent.category.LAUNCHER" />\n                ${leanbackCategory}`
  );
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('AndroidManifest.xml atualizado com sucesso para HTTP e Android TV.');
