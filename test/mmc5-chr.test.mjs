import assert from "node:assert/strict";
import test from "node:test";
import { NES } from "jsnes";
import { installMmc5ChrCorrection } from "../src/mmc5-chr.js";
import { mmc5Cartridge, readPattern, writePattern } from "./support/mmc5-rom.mjs";

function machine(options) {
  const nes = new NES({ emulateSound: false });
  nes.loadROM(mmc5Cartridge(options));
  assert.equal(installMmc5ChrCorrection(nes), true);
  nes.mmap.write(0x5101, 1);
  return nes;
}

test("MMC5 keeps all 64 CHR RAM pages distinct, including off-screen background tiles", () => {
  const { mmap, ppu } = machine();
  mmap.write(0x5104, 2);
  for (let page = 0; page < 64; page++) {
    mmap.write(0x5123, page);
    writePattern(ppu, 0x2a0, page);
    writePattern(ppu, 0x2a8, 0x80);
    mmap.write(0x5c00 + page, page | ((page & 3) << 6));
  }
  assert.equal(mmap.getBgTileData(0, 42, 1, 0), null);
  mmap.write(0x5104, 1);
  mmap.write(0x5127, 37);
  for (let page = 0; page < 64; page++) {
    const { tile, attrib } = mmap.getBgTileData(256, 42, page % 32, page >> 5);
    assert.equal(attrib, (page & 3) << 2);
    assert.equal(tile.pix[0], 2);
    assert.equal(tile.pix[7], page & 1);
    mmap.write(0x5123, page);
    assert.equal(readPattern(ppu, 0x2a0), page);
    assert.equal(ppu.ptTile[42], tile);
    assert.equal(readPattern(ppu, 0x12a0), 37);
  }
});

test("MMC5 mirrored banks share both bitplanes and stay coherent through changes in bank size", () => {
  const { mmap, ppu } = machine();
  mmap.write(0x5123, 7);
  mmap.write(0x5127, 7);
  writePattern(ppu, 0x800, 0x80);
  writePattern(ppu, 0x1808, 0x80);
  assert.equal(ppu.ptTile[128].pix[0], 3);
  assert.equal(readPattern(ppu, 0x1800), 0x80);
  for (const [mode, register, bank, address] of [
    [0, 0x5127, 3, 0x1800],
    [2, 0x5121, 15, 0],
    [3, 0x5124, 30, 0x1000],
  ]) {
    mmap.write(0x5101, mode);
    mmap.write(register, bank);
    assert.equal(readPattern(ppu, address + 8), 0x80);
    assert.equal(ppu.ptTile[address >> 4].pix[0], 3);
  }
});

test("MMC5 sprite and background accesses can select different banks, including upper CHR bits", () => {
  const { mmap, ppu } = machine({ chrSize: 14 });
  mmap.write(0x5123, 65);
  writePattern(ppu, 0, 0x80);
  mmap.write(0x5123, 1);
  writePattern(ppu, 8, 0x80);
  mmap.write(0x512b, 65);
  ppu.updateControlReg1(0x20); // 8x16 sprites
  mmap.onBgRender();
  assert.equal(ppu.ptTile[0].pix[0], 1);
  assert.equal(ppu.ptTile[256].pix[0], 1);
  assert.equal(mmap.getSpritePatternTile(0).pix[0], 2);
  mmap.onSpriteRender();
  assert.equal(ppu.ptTile[0].pix[0], 2);
  mmap.write(0x5104, 2);
  mmap.write(0x5c00, 1);
  mmap.write(0x5104, 1);
  assert.equal(mmap.getBgTileData(0, 0, 0, 0).tile.pix[0], 2);
  mmap.write(0x5130, 1);
  assert.equal(mmap.getBgTileData(0, 0, 0, 0).tile.pix[0], 1);
});

test("MMC5 reset and save states preserve the correction and restore hidden RAM and ExRAM", () => {
  const nes = machine();
  const write = nes.ppu.patternWrite;
  assert.equal(installMmc5ChrCorrection(nes), true);
  assert.equal(nes.ppu.patternWrite, write);
  nes.mmap.write(0x5123, 53);
  writePattern(nes.ppu, 0, 0x80);
  nes.mmap.write(0x5123, 0);
  nes.mmap.write(0x5104, 2);
  nes.mmap.write(0x5c00, 53);
  nes.mmap.write(0x5104, 1);
  const state = JSON.parse(JSON.stringify(nes.toJSON()));
  nes.reset();
  nes.mmap.loadROM();
  nes.mmap.write(0x5101, 1);
  nes.mmap.write(0x5123, 53);
  assert.equal(readPattern(nes.ppu, 0), 0);
  nes.fromJSON(state);
  assert.equal(nes.mmap.bgTileOverride, true);
  assert.equal(nes.mmap.getBgTileData(0, 0, 0, 0).tile.pix[0], 1);
  assert.equal(readPattern(nes.ppu, 0), 0);
  nes.mmap.write(0x5123, 53);
  assert.equal(readPattern(nes.ppu, 0), 0x80);
});

test("MMC5 correction leaves other mappers, CHR ROM, 8 KiB and nonvolatile RAM alone", () => {
  const nes = new NES({ emulateSound: false });
  assert.equal(installMmc5ChrCorrection(nes), false);
  for (const options of [{ mapper: 1 }, { mapper: 4 }, { chrBanks: 1 }, { chrSize: 7 }, { chrSize: 0x7c }]) {
    nes.loadROM(mmc5Cartridge(options));
    const write = nes.ppu.patternWrite;
    assert.equal(installMmc5ChrCorrection(nes), false);
    assert.equal(nes.ppu.patternWrite, write);
  }
});
