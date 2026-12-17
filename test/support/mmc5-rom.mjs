import { cartridge } from "./mmc1-rom.mjs";

// NES 2.0 diagnostic cartridge, 256 KiB of volatile CHR RAM by default.
export function mmc5Cartridge({ chrSize = 12, ...options } = {}) {
  const rom = Buffer.from(cartridge({ mapper: 5, ...options }), "latin1");
  rom.set([0x08, 0, 0, 7, chrSize], 7);
  return rom.toString("latin1");
}

export function writePattern(ppu, address, value) {
  ppu.writeVRAMAddress(address >> 8);
  ppu.writeVRAMAddress(address & 0xff);
  ppu.vramWrite(value);
}

export function readPattern(ppu, address) {
  ppu.writeVRAMAddress(address >> 8);
  ppu.writeVRAMAddress(address & 0xff);
  ppu.vramLoad(); // Discard the old PPU read buffer.
  return ppu.vramLoad();
}
