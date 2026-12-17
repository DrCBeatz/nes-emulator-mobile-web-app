// The pinned JSNES MMC5 mapper skips CHR banking and extended attributes
// when there is no CHR ROM. Give larger RAM-only boards the same tile lookups.
const patchedRoms = new WeakSet();
const patchedMappers = new WeakSet();

function correctMapper(mapper, rom) {
  if (patchedMappers.has(mapper)) return mapper;
  patchedMappers.add(mapper);

  const { ppu } = mapper.nes;
  const ram = new Uint8Array(rom.chrRamSize);
  const Tile = ppu.ptTile[0].constructor;
  const tiles = new Array(ram.length / 16);
  const slots = new Int32Array(8).fill(-1);
  let usingSetB = false;

  // Share decoded tiles across the PPU windows and extended background fetches.
  function tileAt(index) {
    if (!tiles[index]) {
      const tile = new Tile();
      tile.setBuffer(ram.subarray(index * 16, index * 16 + 16));
      tiles[index] = tile;
    }
    return tiles[index];
  }

  // Use 1 KiB slots for all four bank sizes. The last register of each
  // group selects its bank. Set B has only four registers and wraps.
  function bankAt(registers, slot) {
    const span = 8 >> mapper.chrMode;
    const register = (slot | (span - 1)) % registers.length;
    return (registers[register] * span + (slot % span)) % (ram.length / 1024);
  }

  function bind(registers) {
    usingSetB = registers === mapper.chrBankB;
    for (let slot = 0; slot < slots.length; slot++) {
      const bank = bankAt(registers, slot);
      if (slots[slot] === bank) continue;
      slots[slot] = bank;
      ppu.vramMem.set(ram.subarray(bank * 1024, (bank + 1) * 1024), slot * 1024);
      for (let i = 0; i < 64; i++) {
        ppu.ptTile[slot * 64 + i] = tileAt(bank * 64 + i);
      }
    }
    ppu.validTileData = false;
  }

  mapper._applyChrSetA = () => bind(mapper.chrBankA);
  mapper._applyChrSetB = () => bind(mapper.chrBankB);
  mapper._applyChrSetA();

  const patternWrite = ppu.patternWrite;
  ppu.patternWrite = function (address, value) {
    const bank = slots[address >> 10];
    const offset = address & 0x3ff;
    ram[bank * 1024 + offset] = value;
    // Keep $2007 readback and the other bitplane correct in aliased windows.
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] === bank) this.vramMem[i * 1024 + offset] = value;
    }
    patternWrite.call(this, address, value);
  };

  mapper.getSpritePatternTile = function (index) {
    const bank = bankAt(this.chrBankA, index >> 6);
    return tileAt(bank * 64 + (index & 63));
  };

  mapper.getBgTileData = function (_base, index, x, y) {
    if (this.exramMode !== 1) return null;
    const attr = this.exram[y * 32 + x];
    const bank = ((this.chrUpperBits << 6) | (attr & 63)) % (ram.length / 4096);
    return { tile: tileAt(bank * 256 + index), attrib: (attr >> 6) << 2 };
  };

  // The core saves only the visible 8 KiB in its PPU state.
  const toJSON = mapper.toJSON;
  const fromJSON = mapper.fromJSON;
  mapper.toJSON = function () {
    const state = toJSON.call(this);
    state.chrRam = Array.from(ram);
    state.chrRamSetB = usingSetB;
    return state;
  };
  mapper.fromJSON = function (state) {
    ram.fill(0);
    if (state.chrRam) ram.set(state.chrRam);
    tiles.fill(undefined);
    slots.fill(-1);
    fromJSON.call(this, state);
    this.bgTileOverride = this.exramMode === 1;
    bind(state.chrRamSetB ? this.chrBankB : this.chrBankA);
    this._chrBankTarget = usingSetB ? 1 : 0;
  };
  // JSNES serializes the tile cache flag but omits the scanline cache.
  const restorePpu = ppu.fromJSON;
  ppu.fromJSON = function (state) {
    restorePpu.call(this, state);
    this.validTileData = false;
  };
  return mapper;
}

export function installMmc5ChrCorrection(nes) {
  const rom = nes.rom;
  if (!rom || rom.mapperType !== 5 || rom.vromCount !== 0 ||
      !(rom.chrRamSize > 8192) || rom.chrRamSize > 0x100000 || rom.chrNvRamSize) {
    return false;
  }
  if (!patchedRoms.has(rom)) {
    const createMapper = rom.createMapper;
    // NES.reset/fromJSON replace both the mapper and PPU.
    rom.createMapper = function () {
      return correctMapper(createMapper.call(this), this);
    };
    patchedRoms.add(rom);
  }
  correctMapper(nes.mmap, rom);
  return true;
}
