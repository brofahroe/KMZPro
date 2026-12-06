/**
 * Pure JavaScript Telcordia SR-4731 / Bellcore GR-196 OTDR .SOR binary parser (v1.x & v2.x).
 * Extracts General/Supplier/Fixed parameters, KeyEvents (distances, loss, reflectance, type),
 * and downsampled DataPts trace points for charting.
 */

const SPEED_OF_LIGHT_MPS = 299792458.0;

function readCString(buf, state, maxOffset = buf.length) {
  let end = state.pos;
  while (end < maxOffset && buf[end] !== 0) {
    end++;
  }
  const str = buf.slice(state.pos, end).toString('latin1').trim();
  state.pos = end < maxOffset ? end + 1 : end;
  return str;
}

function readAscii(buf, state, len) {
  if (state.pos + len > buf.length) return '';
  const str = buf.slice(state.pos, state.pos + len).toString('ascii');
  state.pos += len;
  return str;
}

function skipBlockHeaderIfPresent(buf, state, blockName, blockEnd) {
  const prefix = `${blockName}\0`;
  if (state.pos + prefix.length <= blockEnd) {
    const candidate = buf.slice(state.pos, state.pos + prefix.length).toString('ascii');
    if (candidate === prefix) {
      state.pos += prefix.length;
      return true;
    }
  }
  return false;
}

function parseMapBlock(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) {
    throw new Error('File .SOR terlalu kecil atau korup.');
  }

  const isV2Header = buf.slice(0, 4).toString('ascii') === 'Map\0';
  const state = { pos: isV2Header ? 4 : 0 };

  const mapVersionRaw = buf.readUInt16LE(state.pos);
  state.pos += 2;
  const mapSize = buf.readUInt32LE(state.pos);
  state.pos += 4;
  const numBlocks = buf.readUInt16LE(state.pos);
  state.pos += 2;

  if (numBlocks < 1 || numBlocks > 128) {
    throw new Error('Header Map .SOR tidak valid (jumlah blok tidak sesuai).');
  }

  const entries = [];
  const hasBoundedMap = mapSize > state.pos && mapSize < buf.length;
  const maxDescriptors = hasBoundedMap ? numBlocks : Math.max(1, numBlocks - 1);
  const limitOffset = hasBoundedMap ? mapSize : buf.length;

  while (state.pos < limitOffset && entries.length < maxDescriptors) {
    const name = readCString(buf, state, limitOffset);
    if (!name || state.pos + 6 > limitOffset) break;
    const rev = buf.readUInt16LE(state.pos);
    state.pos += 2;
    const size = buf.readUInt32LE(state.pos);
    state.pos += 4;
    entries.push({ name, rev, size });
  }

  let dataOffset = mapSize >= state.pos && mapSize < buf.length ? mapSize : state.pos;
  const blocks = {};
  for (const entry of entries) {
    const start = dataOffset;
    const end = Math.min(buf.length, start + entry.size);
    blocks[entry.name] = {
      name: entry.name,
      rev: entry.rev,
      size: entry.size,
      start,
      end,
    };
    dataOffset = start + entry.size;
  }

  const isV2 = isV2Header || mapVersionRaw >= 200;
  return {
    isV2,
    version: (mapVersionRaw / 100).toFixed(2),
    blocks,
  };
}

function parseGenParams(buf, block, isV2) {
  if (!block) return {};
  const state = { pos: block.start };
  const hadHeader = skipBlockHeaderIfPresent(buf, state, 'GenParams', block.end);
  const v2Layout = hadHeader || isV2;

  const language = readAscii(buf, state, 2);
  const cableId = readCString(buf, state, block.end);
  const fiberId = readCString(buf, state, block.end);
  let fiberType = null;
  if (v2Layout && state.pos + 2 <= block.end) {
    fiberType = buf.readUInt16LE(state.pos);
    state.pos += 2;
  }
  const nominalWavelengthNm =
    state.pos + 2 <= block.end ? buf.readUInt16LE(state.pos) : null;
  state.pos += 2;
  const originLocation = readCString(buf, state, block.end);
  const termLocation = readCString(buf, state, block.end);
  const cableCode = readCString(buf, state, block.end);
  const currentDataFlag = readAscii(buf, state, 2);
  const userOffset100ps =
    state.pos + 4 <= block.end ? buf.readInt32LE(state.pos) : 0;
  state.pos += 4;
  let userOffsetDist = 0;
  if (v2Layout && state.pos + 4 <= block.end) {
    userOffsetDist = buf.readInt32LE(state.pos);
    state.pos += 4;
  }

  return {
    language,
    cableId,
    fiberId,
    fiberType,
    nominalWavelengthNm,
    originLocation,
    termLocation,
    cableCode,
    currentDataFlag,
    userOffset100ps,
    userOffsetDist,
  };
}

function parseSupParams(buf, block, isV2) {
  if (!block) return {};
  const state = { pos: block.start };
  skipBlockHeaderIfPresent(buf, state, 'SupParams', block.end);

  const supplier = readCString(buf, state, block.end);
  const mainframeId = readCString(buf, state, block.end);
  const mainframeSn = readCString(buf, state, block.end);
  const moduleId = readCString(buf, state, block.end);
  const moduleSn = readCString(buf, state, block.end);
  const softwareRev = readCString(buf, state, block.end);
  const other = readCString(buf, state, block.end);

  return {
    supplier,
    mainframeId,
    mainframeSn,
    moduleId,
    moduleSn,
    softwareRev,
    other,
  };
}

function parseFxdParams(buf, block, isV2) {
  if (!block) {
    return {
      groupIndex: 1.468,
      metersPer100ps: (1e-10 * SPEED_OF_LIGHT_MPS) / 1.468,
    };
  }
  const state = { pos: block.start };
  const hadHeader = skipBlockHeaderIfPresent(buf, state, 'FxdParams', block.end);
  const v2Layout = hadHeader || isV2;

  const timestampSec = state.pos + 4 <= block.end ? buf.readUInt32LE(state.pos) : 0;
  state.pos += 4;
  const distanceUnits = readAscii(buf, state, 2) || 'mt';
  const actualWavelengthNm =
    state.pos + 2 <= block.end ? buf.readUInt16LE(state.pos) / 10 : null;
  state.pos += 2;
  const acqOffset100ps = state.pos + 4 <= block.end ? buf.readInt32LE(state.pos) : 0;
  state.pos += 4;
  let acqOffsetDist = 0;
  if (v2Layout && state.pos + 4 <= block.end) {
    acqOffsetDist = buf.readInt32LE(state.pos);
    state.pos += 4;
  }

  let tpw = state.pos + 2 <= block.end ? buf.readUInt16LE(state.pos) : 0;
  state.pos += 2;
  if (tpw > 32) tpw = 0;

  const pulseWidthsNs = [];
  for (let i = 0; i < tpw; i++) {
    if (state.pos + 2 > block.end) break;
    pulseWidthsNs.push(buf.readUInt16LE(state.pos));
    state.pos += 2;
  }

  const dataSpacings100ps = [];
  for (let i = 0; i < tpw; i++) {
    if (state.pos + 4 > block.end) break;
    dataSpacings100ps.push(buf.readUInt32LE(state.pos));
    state.pos += 4;
  }

  const numDataPointsList = [];
  for (let i = 0; i < tpw; i++) {
    if (state.pos + 4 > block.end) break;
    numDataPointsList.push(buf.readUInt32LE(state.pos));
    state.pos += 4;
  }

  const groupIndexRaw =
    state.pos + 4 <= block.end ? buf.readUInt32LE(state.pos) : 146800;
  state.pos += 4;
  let groupIndex = groupIndexRaw / 100000;
  if (!Number.isFinite(groupIndex) || groupIndex < 1.2 || groupIndex > 1.8) {
    groupIndex = 1.468;
  }

  const backscatterDb =
    state.pos + 2 <= block.end ? buf.readUInt16LE(state.pos) * -0.1 : null;
  state.pos += 2;
  const numAverages = state.pos + 4 <= block.end ? buf.readUInt32LE(state.pos) : null;
  state.pos += 4;
  if (v2Layout && state.pos + 2 <= block.end) {
    state.pos += 2; // averaging time
  }

  const acqRange100ps = state.pos + 4 <= block.end ? buf.readUInt32LE(state.pos) : 0;
  state.pos += 4;
  if (v2Layout && state.pos + 4 <= block.end) {
    state.pos += 4; // acqRangeDist
  }
  const frontPanelOffset100ps =
    state.pos + 4 <= block.end ? buf.readInt32LE(state.pos) : 0;
  state.pos += 4;

  const metersPer100psOneWay = (1e-10 * SPEED_OF_LIGHT_MPS) / groupIndex;
  const metersPer100ps = metersPer100psOneWay / 2;
  const sampleSpacingMeters =
    dataSpacings100ps[0] > 0
      ? (dataSpacings100ps[0] / 10000) * metersPer100ps
      : null;
  const sampleSpacingMetersOneWay =
    dataSpacings100ps[0] > 0
      ? (dataSpacings100ps[0] / 10000) * metersPer100psOneWay
      : null;

  return {
    timestampIso:
      timestampSec > 0 ? new Date(timestampSec * 1000).toISOString() : null,
    distanceUnits,
    actualWavelengthNm,
    pulseWidthNs: pulseWidthsNs[0] || null,
    pulseWidthsNs,
    dataSpacing100ps: dataSpacings100ps[0] || null,
    sampleSpacingMeters,
    sampleSpacingMetersOneWay,
    numDataPoints: numDataPointsList[0] || null,
    groupIndex: Math.round(groupIndex * 100000) / 100000,
    backscatterDb,
    numAverages,
    acqRangeMeters: Math.round(acqRange100ps * metersPer100ps * 10) / 10,
    acqRangeMetersOneWay: Math.round(acqRange100ps * metersPer100psOneWay * 10) / 10,
    acqOffsetMeters: Math.round(acqOffset100ps * metersPer100ps * 10) / 10,
    acqOffsetDist,
    frontPanelOffsetMeters:
      Math.round(frontPanelOffset100ps * metersPer100ps * 10) / 10,
    frontPanelOffsetMetersOneWay:
      Math.round(frontPanelOffset100ps * metersPer100psOneWay * 10) / 10,
    metersPer100ps,
    metersPer100psOneWay,
  };
}

function classifyEventCode(eventCode, isLastEvent) {
  const code = (eventCode || '').toUpperCase();
  const c0 = code[0] || '0';
  const c1 = code[1] || 'F';

  const baseType =
    c0 === '0'
      ? 'Non-reflektif'
      : c0 === '1'
      ? 'Reflektif'
      : c0 === '2'
      ? 'Reflektif jenuh'
      : 'Tidak diketahui';

  const endMap = {
    E: ' - ujung fiber',
    A: ' - ditambahkan manual',
    M: ' - dipindahkan manual',
    F: ' - terdeteksi otomatis',
    O: ' - di luar jangkauan alat',
    D: ' - ujung fiber diubah manual',
  };
  const endSuffix = endMap[c1] || '';

  if (c1 === 'E' || c1 === 'D' || (isLastEvent && c0 === '1' && code.includes('E'))) {
    return {
      kind: 'end',
      typeLabel: `${baseType}${endSuffix || ' - ujung fiber'}`,
    };
  }
  if (c0 === '1') {
    return {
      kind: 'reflective',
      typeLabel: `${baseType}${endSuffix}`,
    };
  }
  if (c0 === '2') {
    return {
      kind: 'other',
      typeLabel: `${baseType}${endSuffix}`,
    };
  }
  return {
    kind: 'splice',
    typeLabel: `${baseType}${endSuffix}`,
  };
}

function parseKeyEvents(buf, block, isV2, metersPer100ps, metersPer100psOneWay) {
  if (!block) {
    return {
      events: [],
      endToEndLossDb: null,
      opticalReturnLossDb: null,
    };
  }

  const state = { pos: block.start };
  const hadHeader = skipBlockHeaderIfPresent(buf, state, 'KeyEvents', block.end);
  const v2Layout = hadHeader || isV2;

  if (state.pos + 2 > block.end) {
    return { events: [], endToEndLossDb: null, opticalReturnLossDb: null };
  }

  const numEvents = buf.readUInt16LE(state.pos);
  state.pos += 2;

  const events = [];
  for (let i = 0; i < numEvents; i++) {
    if (state.pos + 22 > block.end) break;

    const eventNumber = buf.readUInt16LE(state.pos);
    state.pos += 2;
    const propTime100ps = buf.readUInt32LE(state.pos);
    state.pos += 4;
    const slopeDbPerKm = buf.readInt16LE(state.pos) / 1000;
    state.pos += 2;
    const spliceLossDb = buf.readInt16LE(state.pos) / 1000;
    state.pos += 2;
    const reflectanceRaw = buf.readInt32LE(state.pos);
    state.pos += 4;
    const reflectanceDb = reflectanceRaw === -2147483648 || reflectanceRaw === 0 ? null : reflectanceRaw / 1000;
    const eventCode = readAscii(buf, state, 6);
    const lossMethod = readAscii(buf, state, 2);

    if (v2Layout) {
      if (state.pos + 20 > block.end) break;
      state.pos += 20; // 5 x uint32LE marker locations
    }

    const comment = readCString(buf, state, block.end);
    const distanceMeters = Math.round(propTime100ps * metersPer100ps * 100) / 100;
    const distanceMetersOneWay = Math.round(propTime100ps * metersPer100psOneWay * 100) / 100;
    const isLast = i === numEvents - 1;
    const { kind, typeLabel } = classifyEventCode(eventCode, isLast);

    events.push({
      eventNumber: eventNumber || i + 1,
      distanceMeters,
      distanceMetersOneWay,
      distanceKm: Math.round((distanceMeters / 1000) * 10000) / 10000,
      propTime100ps,
      slopeDbPerKm: Math.round(slopeDbPerKm * 1000) / 1000,
      lossDb: Math.round(spliceLossDb * 1000) / 1000,
      reflectanceDb: reflectanceDb !== null ? Math.round(reflectanceDb * 100) / 100 : null,
      eventCode,
      lossMethod,
      kind,
      typeLabel,
      comment,
    });
  }

  let endToEndLossDb = null;
  let opticalReturnLossDb = null;
  if (state.pos + 14 <= block.end) {
    endToEndLossDb = Math.round((buf.readInt32LE(state.pos) / 1000) * 1000) / 1000;
    state.pos += 12; // endToEndLoss (4) + spanStart (4) + spanEnd (4)
    opticalReturnLossDb = Math.round((buf.readUInt16LE(state.pos) / 1000) * 100) / 100;
  }

  return {
    events,
    endToEndLossDb,
    opticalReturnLossDb,
  };
}

function parseDataPts(buf, block, isV2, fxd) {
  if (!block || !fxd.sampleSpacingMeters) return [];
  try {
    const state = { pos: block.start };
    skipBlockHeaderIfPresent(buf, state, 'DataPts', block.end);
    if (state.pos + 6 > block.end) return [];

    const totalPointsDeclared = buf.readUInt32LE(state.pos);
    state.pos += 4;
    let numScaleFactors = buf.readInt16LE(state.pos);
    state.pos += 2;
    if (numScaleFactors < 1 || numScaleFactors > 16) numScaleFactors = 1;

    const rawDb = [];
    for (let s = 0; s < numScaleFactors; s++) {
      if (state.pos + 6 > block.end) break;
      const count = buf.readUInt32LE(state.pos);
      state.pos += 4;
      const scaleRaw = buf.readInt16LE(state.pos);
      state.pos += 2;
      const scaleFactor = scaleRaw !== 0 ? scaleRaw / 1000 : 1.0;

      const available = Math.min(count, Math.floor((block.end - state.pos) / 2));
      for (let i = 0; i < available; i++) {
        const val = buf.readUInt16LE(state.pos);
        state.pos += 2;
        rawDb.push(-0.001 * val * scaleFactor);
      }
    }

    if (rawDb.length < 2) return [];
    let maxDb = -Infinity;
    for (const v of rawDb) {
      if (v > maxDb) maxDb = v;
    }

    // Shift trace so noise floor is near 0 dB and peak is positive (standard OTDR display)
    let minDb = Infinity;
    for (const v of rawDb) {
      if (v < minDb) minDb = v;
    }
    const maxPts = 320;
    const step = rawDb.length > maxPts ? rawDb.length / maxPts : 1;
    const out = [];
    const totalLen = Math.min(rawDb.length, totalPointsDeclared || rawDb.length);
    for (let idx = 0; idx < totalLen; idx += step) {
      const i = Math.min(rawDb.length - 1, Math.round(idx));
      const distM = Math.round(i * fxd.sampleSpacingMeters * 10) / 10;
      const relDb = Math.round((rawDb[i] - minDb) * 100) / 100;
      out.push([distM, relDb]);
    }
    const lastIdx = rawDb.length - 1;
    const lastDist = Math.round(lastIdx * fxd.sampleSpacingMeters * 10) / 10;
    if (out.length === 0 || out[out.length - 1][0] < lastDist) {
      out.push([lastDist, Math.round((rawDb[lastIdx] - minDb) * 100) / 100]);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Parse a .SOR binary buffer and return metadata, events, and downsampled trace points.
 */
function parseSorBuffer(buffer, filename = 'trace.sor') {
  const mapInfo = parseMapBlock(buffer);
  const { isV2, version, blocks } = mapInfo;

  const gen = parseGenParams(buffer, blocks.GenParams, isV2);
  const sup = parseSupParams(buffer, blocks.SupParams, isV2);
  const fxd = parseFxdParams(buffer, blocks.FxdParams, isV2);
  const key = parseKeyEvents(
    buffer,
    blocks.KeyEvents,
    isV2,
    fxd.metersPer100ps,
    fxd.metersPer100psOneWay
  );
  const tracePoints = parseDataPts(buffer, blocks.DataPts, isV2, fxd);

  const endEvent =
    key.events.find((e) => e.kind === 'end') ||
    (key.events.length > 0 ? key.events[key.events.length - 1] : null);
  const fiberLengthMeters = endEvent
    ? endEvent.distanceMeters
    : fxd.acqRangeMeters || 0;
  const fiberLengthMetersOneWay = endEvent
    ? endEvent.distanceMetersOneWay
    : fxd.acqRangeMetersOneWay || 0;

  return {
    filename,
    sorVersion: version,
    defaultTimeMode: 'roundtrip',
    info: {
      cableId: gen.cableId || '-',
      fiberId: gen.fiberId || '-',
      originLocation: gen.originLocation || '-',
      termLocation: gen.termLocation || '-',
      wavelengthNm: fxd.actualWavelengthNm || gen.nominalWavelengthNm || null,
      pulseWidthNs: fxd.pulseWidthNs,
      groupIndex: fxd.groupIndex,
      distanceUnits: fxd.distanceUnits || 'mt',
      acqRangeMeters: fxd.acqRangeMeters || null,
      acqRangeMetersOneWay: fxd.acqRangeMetersOneWay || null,
      sampleSpacingMeters: fxd.sampleSpacingMeters
        ? Math.round(fxd.sampleSpacingMeters * 1000) / 1000
        : null,
      sampleSpacingMetersOneWay: fxd.sampleSpacingMetersOneWay
        ? Math.round(fxd.sampleSpacingMetersOneWay * 1000) / 1000
        : null,
      frontPanelOffsetMeters: fxd.frontPanelOffsetMeters || 0,
      frontPanelOffsetMetersOneWay: fxd.frontPanelOffsetMetersOneWay || 0,
      supplier: sup.supplier || '-',
      deviceModel: sup.moduleId || sup.mainframeId || '-',
      timestampIso: fxd.timestampIso,
      eventCount: key.events.length,
      fiberLengthMeters,
      fiberLengthMetersOneWay,
      endToEndLossDb: key.endToEndLossDb,
      opticalReturnLossDb: key.opticalReturnLossDb,
    },
    events: key.events,
    tracePoints,
  };
}

module.exports = { parseSorBuffer };
