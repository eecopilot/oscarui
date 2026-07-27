import path from 'node:path';

import { iosCompileCommand, prepareIosHost } from './ios-host.mjs';
import { prepareAndroidHost } from './android-host.mjs';
import { runIosLogged } from './dev/ios-simulators.mjs';
import { ensureGradle, runAndroidLogged } from './dev/android-env.mjs';

export function compileIos(root, config, options = {}) {
  const host = prepareIosHost(root, config, options);
  console.log(`→ ${host.project}`);
  console.log(`→ .aic/ios/${host.appName}/*.swift`);
  console.log(`→ iOS host template: ${host.template}`);

  const [command, args] = iosCompileCommand(root, config);
  console.log('');
  runIosLogged(command, args, root);

  console.log('');
  console.log('✓ iOS host compiled without launching a simulator');
}

export function compileAndroid(root, screens, config, options = {}) {
  const host = prepareAndroidHost(root, screens, config, options);
  console.log(`→ .aic/android`);
  console.log(`→ .aic/android/app/src/main/java/app/generated/*.kt`);
  console.log(`→ Android host template: ${host.template}`);

  const gradle = ensureGradle(root);
  console.log('');
  runAndroidLogged(gradle, ['--no-daemon', '--console=plain', '-p', path.join(root, '.aic/android'), ':app:assembleDebug'], root);

  console.log('');
  console.log('✓ Android host compiled without launching an emulator');
}
