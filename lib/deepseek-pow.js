const RATE = 136;
const ROUNDS = 23;

const RC_ALL = [
  0x0000000000000001n,
  0x0000000000008082n,
  0x800000000000808an,
  0x8000000080008000n,
  0x000000000000808bn,
  0x0000000080000001n,
  0x8000000080008081n,
  0x8000000000008009n,
  0x000000000000008an,
  0x0000000000000088n,
  0x0000000080008009n,
  0x000000008000000an,
  0x000000008000808bn,
  0x800000000000008bn,
  0x8000000000008089n,
  0x8000000000008003n,
  0x8000000000008002n,
  0x8000000000000080n,
  0x000000000000800an,
  0x800000008000000an,
  0x8000000080008081n,
  0x8000000000008080n,
  0x0000000080000001n,
  0x8000000080008008n,
];
const RC = RC_ALL.slice(1).map((value) => [
  Number(value & 0xffffffffn),
  Number(value >> 32n),
]);

const ROT = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
];

const sLo = new Uint32Array(25);
const sHi = new Uint32Array(25);
const bLo = new Uint32Array(25);
const bHi = new Uint32Array(25);
const cLo = new Uint32Array(5);
const cHi = new Uint32Array(5);
const dLo = new Uint32Array(5);
const dHi = new Uint32Array(5);
const block = new Uint8Array(RATE);
const digits = new Uint8Array(16);
const out = new Uint8Array(32);

function permute() {
  for (let round = 0; round < ROUNDS; round += 1) {
    for (let x = 0; x < 5; x += 1) {
      cLo[x] = (sLo[x] ^ sLo[x + 5] ^ sLo[x + 10] ^ sLo[x + 15] ^ sLo[x + 20]) >>> 0;
      cHi[x] = (sHi[x] ^ sHi[x + 5] ^ sHi[x + 10] ^ sHi[x + 15] ^ sHi[x + 20]) >>> 0;
    }

    for (let x = 0; x < 5; x += 1) {
      const next = (x + 1) % 5;
      const prev = (x + 4) % 5;
      const lo = cLo[next];
      const hi = cHi[next];
      const rLo = ((lo << 1) | (hi >>> 31)) >>> 0;
      const rHi = ((hi << 1) | (lo >>> 31)) >>> 0;
      dLo[x] = (cLo[prev] ^ rLo) >>> 0;
      dHi[x] = (cHi[prev] ^ rHi) >>> 0;
    }

    for (let y = 0; y < 5; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        const index = x + 5 * y;
        sLo[index] = (sLo[index] ^ dLo[x]) >>> 0;
        sHi[index] = (sHi[index] ^ dHi[x]) >>> 0;
      }
    }

    for (let y = 0; y < 5; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        const source = x + 5 * y;
        const destination = y + 5 * ((2 * x + 3 * y) % 5);
        const rotation = ROT[x][y];
        let lo = sLo[source];
        let hi = sHi[source];

        if (rotation > 0 && rotation < 32) {
          const nextLo = ((lo << rotation) | (hi >>> (32 - rotation))) >>> 0;
          const nextHi = ((hi << rotation) | (lo >>> (32 - rotation))) >>> 0;
          lo = nextLo;
          hi = nextHi;
        } else if (rotation === 32) {
          const swap = lo;
          lo = hi;
          hi = swap;
        } else if (rotation > 32) {
          const shift = rotation - 32;
          const nextLo = ((hi << shift) | (lo >>> (32 - shift))) >>> 0;
          const nextHi = ((lo << shift) | (hi >>> (32 - shift))) >>> 0;
          lo = nextLo;
          hi = nextHi;
        }

        bLo[destination] = lo;
        bHi[destination] = hi;
      }
    }

    for (let y = 0; y < 5; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        const index = x + 5 * y;
        const next = ((x + 1) % 5) + 5 * y;
        const next2 = ((x + 2) % 5) + 5 * y;
        sLo[index] = (bLo[index] ^ (~bLo[next] & bLo[next2])) >>> 0;
        sHi[index] = (bHi[index] ^ (~bHi[next] & bHi[next2])) >>> 0;
      }
    }

    sLo[0] = (sLo[0] ^ RC[round][0]) >>> 0;
    sHi[0] = (sHi[0] ^ RC[round][1]) >>> 0;
  }
}

function absorb(buffer, offset = 0) {
  for (let lane = 0; lane < RATE / 8; lane += 1) {
    const index = offset + lane * 8;
    sLo[lane] =
      (sLo[lane] ^
        (buffer[index] |
          (buffer[index + 1] << 8) |
          (buffer[index + 2] << 16) |
          (buffer[index + 3] << 24))) >>>
      0;
    sHi[lane] =
      (sHi[lane] ^
        (buffer[index + 4] |
          (buffer[index + 5] << 8) |
          (buffer[index + 6] << 16) |
          (buffer[index + 7] << 24))) >>>
      0;
  }
  permute();
}

function squeeze() {
  for (let lane = 0; lane < 4; lane += 1) {
    const lo = sLo[lane];
    const hi = sHi[lane];
    const index = lane * 8;
    out[index] = lo & 0xff;
    out[index + 1] = (lo >>> 8) & 0xff;
    out[index + 2] = (lo >>> 16) & 0xff;
    out[index + 3] = (lo >>> 24) & 0xff;
    out[index + 4] = hi & 0xff;
    out[index + 5] = (hi >>> 8) & 0xff;
    out[index + 6] = (hi >>> 16) & 0xff;
    out[index + 7] = (hi >>> 24) & 0xff;
  }
}

function resetState() {
  sLo.fill(0);
  sHi.fill(0);
}

export function hash23Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const padded = Math.ceil((bytes.length + 1) / RATE) * RATE;
  const buffer = new Uint8Array(padded);
  buffer.set(bytes);
  buffer[bytes.length] = 0x06;
  buffer[padded - 1] ^= 0x80;

  resetState();
  for (let offset = 0; offset < padded; offset += RATE) absorb(buffer, offset);
  squeeze();

  let hex = '';
  for (const byte of out) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

function targetLanes(targetHex) {
  const hex = String(targetHex || '').replace(/[^0-9a-fA-F]/g, '').padEnd(64, '0').slice(0, 64);
  const bytes = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }

  const lanes = new Uint32Array(8);
  for (let index = 0; index < 8; index += 1) {
    const offset = index * 4;
    lanes[index] =
      (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
      0;
  }
  return lanes;
}

export function solvePowHash(prefix, targetHex, limit, start = 0) {
  const text = String(prefix || '');
  const prefixBytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    prefixBytes[index] = text.charCodeAt(index) & 0xff;
  }
  const target = targetLanes(targetHex);
  const max = Math.max(0, Number(limit) || 0);
  const first = Math.max(0, Number(start) || 0);

  for (let nonce = first; nonce <= max; nonce += 1) {
    block.fill(0);
    block.set(prefixBytes);

    let value = nonce;
    let count = 0;
    if (value === 0) {
      digits[count] = 48;
      count += 1;
    } else {
      while (value > 0) {
        digits[count] = 48 + (value % 10);
        value = Math.floor(value / 10);
        count += 1;
      }
    }

    const length = prefixBytes.length + count;
    for (let index = 0; index < count; index += 1) {
      block[prefixBytes.length + index] = digits[count - 1 - index];
    }
    block[length] = 0x06;
    block[RATE - 1] ^= 0x80;

    resetState();
    absorb(block, 0);

    if (
      (sLo[0] >>> 0) === target[0] &&
      (sHi[0] >>> 0) === target[1] &&
      (sLo[1] >>> 0) === target[2] &&
      (sHi[1] >>> 0) === target[3] &&
      (sLo[2] >>> 0) === target[4] &&
      (sHi[2] >>> 0) === target[5] &&
      (sLo[3] >>> 0) === target[6] &&
      (sHi[3] >>> 0) === target[7]
    ) {
      return nonce;
    }
  }
  return -1;
}

export { out as hashBytes };
