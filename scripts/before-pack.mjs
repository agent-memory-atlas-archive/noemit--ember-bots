import { Arch } from 'builder-util';
const targetArchitectures = new WeakMap();

const NORMALIZED_LINUX_TARGETS = new Map([
  ['appImage', 'AppImage'],
  ['deb', 'deb'],
]);

/** Builder's AppImage ${arch} macro spells x64 as x86_64 and deb spells x64 as amd64.
 * Set those target options before artifact construction/hashing, using the requested
 * architecture (never the host). Other targets keep their native ${arch} patterns.
 * No output is renamed.
 */
export default function beforePack(context) {
  if (context.electronPlatformName !== 'linux') return;
  for (const target of context.targets) {
    const ext = NORMALIZED_LINUX_TARGETS.get(target.name);
    if (!ext) continue;
    const arch = Arch[context.arch];
    if (!['x64', 'arm64'].includes(arch)) throw new Error(`Review the release contract before packaging ${ext} for ${arch}.`);
    const previous = targetArchitectures.get(target);
    if (previous !== undefined && previous !== arch) throw new Error(`Build each ${ext} architecture separately in a clean directory; shared target options cannot safely name multiple architectures.`);
    targetArchitectures.set(target, arch);
    target.options.artifactName = `Ember-linux-${arch}.${ext}`;
  }
}
