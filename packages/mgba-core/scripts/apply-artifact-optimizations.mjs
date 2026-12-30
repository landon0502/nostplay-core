#!/usr/bin/env node
// Applies local mGBA performance patches to a clean pinned source tree before building WASM artifacts.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) {
  console.error('Usage: node scripts/apply-artifact-optimizations.mjs <mgba-source-dir>');
  process.exit(2);
}

const dispatchDir = path.join(packageRoot, 'native', 'arm-dispatch');
for (const [name, target] of [
  ['isa-arm-dispatch.inc', 'src/arm/isa-arm-dispatch.inc'],
  ['isa-thumb-dispatch.inc', 'src/arm/isa-thumb-dispatch.inc'],
]) {
  await writeFile(path.join(sourceDir, target), await readFile(path.join(dispatchDir, name)));
}

const armPath = path.join(sourceDir, 'src/arm/arm.c');
let arm = await readFile(armPath, 'utf8');
if (!arm.includes('ARMInstructionDispatch')) {
  arm = arm.replace(
    '#include <mgba/internal/arm/isa-thumb.h>',
    '#include <mgba/internal/arm/isa-thumb.h>\nvoid ARMInstructionDispatch(struct ARMCore* cpu, uint32_t opcode, unsigned index);\nvoid ThumbInstructionDispatch(struct ARMCore* cpu, uint32_t opcode, unsigned index);',
  );
  arm = arm.replace(
    '\tARMInstruction instruction = _armTable[((opcode >> 16) & 0xFF0) | ((opcode >> 4) & 0x00F)];\n\tinstruction(cpu, opcode);',
    '\tARMInstructionDispatch(cpu, opcode, ((opcode >> 16) & 0xFF0) | ((opcode >> 4) & 0x00F));',
  );
  arm = arm.replace(
    '\tThumbInstruction instruction = _thumbTable[opcode >> 6];\n\tinstruction(cpu, opcode);',
    '\tThumbInstructionDispatch(cpu, opcode, opcode >> 6);',
  );
  await writeFile(armPath, arm);
}

for (const [file, marker, inc] of [
  ['src/arm/isa-arm.c', 'void ARMInstructionDispatch', '#include "isa-arm-dispatch.inc"'],
  ['src/arm/isa-thumb.c', 'void ThumbInstructionDispatch', '#include "isa-thumb-dispatch.inc"'],
]) {
  const target = path.join(sourceDir, file);
  let text = await readFile(target, 'utf8');
  if (!text.includes(marker)) {
    text += `\n${inc}\n`;
    await writeFile(target, text);
  }
}
