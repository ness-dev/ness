#!/usr/bin/env node
// Builds the iOS Simulator helper (native/ness-sim) into resources/bin/.
//
// macOS only: the helper talks to Xcode's private CoreSimulator framework,
// which exists nowhere else. On other hosts (Linux CI, Linux packaging) this
// is a no-op and Ness simply never offers Simulator tabs.
//
// The binary is universal (arm64 + x86_64) so one build serves both DMGs.
// Only the system clang and SDK are needed, not Xcode proper; Xcode is a
// runtime requirement (CoreSimulator ships with it), not a build one.
import { execFileSync } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'native', 'ness-sim', 'ness-sim.m')
const out = join(root, 'resources', 'bin', 'ness-sim')

if (process.platform !== 'darwin') {
  console.log('[ness-sim] skipped: not macOS')
  process.exit(0)
}

try {
  if (statSync(out).mtimeMs >= statSync(src).mtimeMs && !process.argv.includes('--force')) {
    console.log('[ness-sim] up to date')
    process.exit(0)
  }
} catch {
  // No previous build.
}

mkdirSync(dirname(out), { recursive: true })
const frameworks = ['Foundation', 'CoreImage', 'ImageIO', 'IOSurface', 'CoreGraphics'].flatMap((f) => [
  '-framework',
  f
])
try {
  execFileSync(
    'xcrun',
    [
      'clang',
      '-fobjc-arc',
      '-O2',
      '-Wall',
      '-Werror',
      '-mmacosx-version-min=13.0',
      '-arch',
      'arm64',
      '-arch',
      'x86_64',
      ...frameworks,
      src,
      '-o',
      out
    ],
    { stdio: 'inherit' }
  )
  console.log(`[ness-sim] built ${out}`)
} catch (err) {
  // Locally a missing toolchain shouldn't block `npm run dev`; Simulator
  // tabs just stay unavailable. On CI (or with --strict) it must fail, or a
  // release would quietly ship a DMG without the helper.
  const strict = !!process.env.CI || process.argv.includes('--strict')
  console.warn(`[ness-sim] build failed${strict ? '' : ', Simulator tabs will be unavailable'}: ${err.message}`)
  process.exit(strict ? 1 : 0)
}
