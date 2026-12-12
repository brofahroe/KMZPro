const express = require('express');
const multer = require('multer');
const path = require('path');
const { parseKmzBuffer } = require('./kmzParser');
const { calculateOpname } = require('./opnameCalculator');

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 500 },
});

app.use(
  express.static(path.join(__dirname, '..', 'public'), {
    setHeaders(res, filePath) {
      if (filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Service-Worker-Allowed', '/');
      } else if (filePath.endsWith('.webmanifest')) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      }
    },
  })
);

function parseOptions(body = {}) {
  const angleThreshold = parseFloat(body.angleThreshold);
  const maxConsecSusp = parseInt(body.maxConsecSusp, 10);
  const crossing9mMaxDist = parseFloat(body.crossing9mMaxDist);
  const maxHasbelMeters = parseFloat(body.maxHasbelMeters);
  const slackIntervalMeters = parseFloat(body.slackIntervalMeters);
  const includeExisting =
    body.includeExisting === undefined
      ? true
      : body.includeExisting === 'true' || body.includeExisting === true;
  const networkMode = ['auto', 'distribusi', 'subfeeder', 'feeder'].includes(body.networkMode)
    ? body.networkMode
    : 'auto';

  return {
    angleThreshold: Number.isFinite(angleThreshold) ? angleThreshold : 30.0,
    maxConsecSusp: Number.isFinite(maxConsecSusp) ? maxConsecSusp : 2,
    crossing9mMaxDist:
      Number.isFinite(crossing9mMaxDist) && crossing9mMaxDist >= 0
        ? crossing9mMaxDist
        : 60.0,
    maxHasbelMeters:
      Number.isFinite(maxHasbelMeters) && maxHasbelMeters >= 0
        ? maxHasbelMeters
        : 3000,
    slackIntervalMeters: Number.isFinite(slackIntervalMeters) ? slackIntervalMeters : 400,
    includeExisting,
    networkMode,
  };
}

const opnameUpload = upload.fields([
  { name: 'kmzFiles', maxCount: 500 },
  { name: 'kmzFile', maxCount: 1 },
]);

function extractUploadedFiles(req) {
  const arr = req.files?.kmzFiles || [];
  if (arr.length > 0) return arr;
  const single = req.files?.kmzFile || [];
  return single;
}

async function processOpnameFiles(files, options) {
  const opnameList = [];
  for (const f of files) {
    const kmzData = await parseKmzBuffer(f.buffer, f.originalname);
    const op = calculateOpname(kmzData, options);
    opnameList.push(op);
  }

  if (opnameList.length === 1) {
    return { isMulti: false, opnameList, opname: opnameList[0] };
  }

  const combinedRows = [];
  const combinedCables = [];
  const combinedSlings = [];
  const poleByLabel = {};
  const deadEndByType = {};
  const zeroAccPoles = [];
  const totals = {
    totalPoles: 0,
    newPoles: 0,
    existingPoles: 0,
    deadEnd: 0,
    deadEndByType,
    primaryDeadEndType: null,
    suspension: 0,
    slackHanger: 0,
    poleClamp: 0,
    buldogGrip: 0,
    jointClosure: 0,
    slingWireMeters: 0,
    cableNominalMeters: 0,
    cable2DMeters: 0,
    poleByLabel,
    zeroAccPoles,
  };

  for (const op of opnameList) {
    for (const r of op.rows) {
      combinedRows.push({ ...r, cluster: op.clusterTitle });
    }
    for (const c of op.cables) {
      combinedCables.push({ ...c, line: `${op.clusterTitle} | ${c.line}` });
    }
    combinedSlings.push(...op.slings);

    const t = op.totals;
    totals.totalPoles += t.totalPoles;
    totals.newPoles += t.newPoles;
    totals.existingPoles += t.existingPoles;
    totals.deadEnd += t.deadEnd;
    for (const [deType, cnt] of Object.entries(t.deadEndByType || {})) {
      deadEndByType[deType] = (deadEndByType[deType] || 0) + cnt;
    }
    totals.suspension += t.suspension;
    totals.slackHanger += t.slackHanger;
    totals.poleClamp += t.poleClamp;
    totals.buldogGrip += t.buldogGrip;
    totals.jointClosure += t.jointClosure || 0;
    totals.slingWireMeters += t.slingWireMeters;
    totals.cableNominalMeters += t.cableNominalMeters;
    totals.cable2DMeters += t.cable2DMeters;
    for (const [lbl, cnt] of Object.entries(t.poleByLabel)) {
      poleByLabel[lbl] = (poleByLabel[lbl] || 0) + cnt;
    }
    zeroAccPoles.push(...t.zeroAccPoles);
  }

  const combinedDeadEndTypes = Object.keys(deadEndByType);
  totals.primaryDeadEndType =
    combinedDeadEndTypes.length === 1 ? combinedDeadEndTypes[0] : null;

  const opname = {
    clusterTitle: `${opnameList.length} Cluster (${opnameList.map((o) => o.clusterTitle).join(', ')})`,
    cables: combinedCables,
    slings: combinedSlings,
    rows: combinedRows,
    totals,
  };

  return { isMulti: true, opnameList, opname };
}

app.post('/api/analyze', opnameUpload, async (req, res) => {
  try {
    const files = extractUploadedFiles(req);
    if (files.length === 0) {
      return res.status(400).json({ error: 'File KMZ/KML wajib diunggah.' });
    }
    const result = await processOpnameFiles(files, parseOptions(req.body));
    res.json({
      filename: files.map((f) => f.originalname).join(', '),
      fileCount: files.length,
      opname: result.opname,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal memproses file KMZ.' });
  }
});

app.post('/api/export', opnameUpload, async (req, res) => {
  try {
    const files = extractUploadedFiles(req);
    if (files.length === 0) {
      return res.status(400).json({ error: 'File KMZ/KML wajib diunggah.' });
    }
    const result = await processOpnameFiles(files, parseOptions(req.body));
    const { buildOpnameWorkbookBuffer, buildMultiOpnameWorkbookBuffer } = require('./excelExporter');
    const xlsxBuffer = result.isMulti
      ? await buildMultiOpnameWorkbookBuffer(result.opnameList, result.opname)
      : await buildOpnameWorkbookBuffer(result.opname);

    const outName = result.isMulti
      ? `Opname_Gabungan_${files.length}_File.xlsx`
      : `Opname_${path
          .basename(files[0].originalname, path.extname(files[0].originalname))
          .replace(/[^\w\- ]+/g, '_')}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
    res.send(Buffer.from(xlsxBuffer));
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal mengekspor Excel.' });
  }
});

const mfUpload = upload.fields([
  { name: 'baseKmz', maxCount: 1 },
  { name: 'mfKmz', maxCount: 50 },
]);

function parseMfOptions(body = {}) {
  const mode = body.mode === 'mf_to_white' ? 'mf_to_white' : 'upgrade_to_4';
  const toleranceMeters = parseFloat(body.toleranceMeters);
  const overrideColor =
    body.overrideColor === 'true' || body.overrideColor === true;
  const targetPoleFolder =
    body.targetPoleFolder === 'EXISTING POLE 7-4'
      ? 'EXISTING POLE 7-4'
      : 'NEW POLE 7-4';
  return {
    mode,
    toleranceMeters: Number.isFinite(toleranceMeters) ? toleranceMeters : 5.0,
    overrideColor,
    targetPoleFolder,
    poleColor: body.poleColor || (mode === 'mf_to_white' ? '#ffffff' : '#ef4444'),
  };
}

app.post('/api/mf-preview', mfUpload, async (req, res) => {
  try {
    const baseFile = req.files?.baseKmz?.[0];
    const mfFiles = req.files?.mfKmz || [];
    if (!baseFile || mfFiles.length === 0) {
      return res.status(400).json({ error: 'File KMZ Awal dan KMZ pembanding wajib diunggah.' });
    }
    const { editKmzForMf } = require('./kmzMfEditor');
    const result = await editKmzForMf(
      baseFile.buffer,
      baseFile.originalname,
      mfFiles.map((f) => ({ buffer: f.buffer, filename: f.originalname })),
      parseMfOptions(req.body)
    );
    res.json({ summary: result.summary, changes: result.changes });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal memproses edit KMZ.' });
  }
});

app.post('/api/mf-export', mfUpload, async (req, res) => {
  try {
    const baseFile = req.files?.baseKmz?.[0];
    const mfFiles = req.files?.mfKmz || [];
    if (!baseFile || mfFiles.length === 0) {
      return res.status(400).json({ error: 'File KMZ Awal dan KMZ pembanding wajib diunggah.' });
    }
    const opts = parseMfOptions(req.body);
    const { editKmzForMf } = require('./kmzMfEditor');
    const result = await editKmzForMf(
      baseFile.buffer,
      baseFile.originalname,
      mfFiles.map((f) => ({ buffer: f.buffer, filename: f.originalname })),
      opts
    );
    const baseName = path
      .basename(baseFile.originalname, path.extname(baseFile.originalname))
      .replace(/[^\w\- ]+/g, '_');
    const outName =
      opts.mode === 'mf_to_white'
        ? `${baseName}_MF_WHITE.kmz`
        : `${baseName}_EDITED_MF.kmz`;

    res.setHeader('Content-Type', 'application/vnd.google-earth.kmz');
    res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
    res.send(result.kmzBuffer);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal mengekspor KMZ hasil edit.' });
  }
});

function parsePoleRenumberOptions(body = {}) {
  const toleranceMeters = parseFloat(body.toleranceMeters);
  return {
    toleranceMeters:
      Number.isFinite(toleranceMeters) && toleranceMeters >= 0
        ? toleranceMeters
        : 10,
  };
}

app.post('/api/pole-renumber-preview', upload.single('kmzFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File KMZ/KML wajib diunggah.' });
    }
    const { renumberNewPoles } = require('./kmzPoleRenumber');
    const result = await renumberNewPoles(
      req.file.buffer,
      req.file.originalname,
      parsePoleRenumberOptions(req.body)
    );
    res.json({
      summary: result.summary,
      results: result.results,
      unmatched: result.unmatched,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal menomori ulang pole.' });
  }
});

app.post('/api/pole-renumber-export', upload.single('kmzFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File KMZ/KML wajib diunggah.' });
    }
    const { renumberNewPoles } = require('./kmzPoleRenumber');
    const result = await renumberNewPoles(
      req.file.buffer,
      req.file.originalname,
      parsePoleRenumberOptions(req.body)
    );
    if (result.results.length === 0) {
      return res.status(400).json({
        error: 'Tidak ada pole yang terhubung ke jalur kabel dalam toleransi yang dipilih.',
      });
    }

    const baseName = path
      .basename(req.file.originalname, path.extname(req.file.originalname))
      .replace(/[^\w\- ]+/g, '_');
    const ext = path.extname(req.file.originalname).toLowerCase() === '.kml' ? 'kml' : 'kmz';
    const outName = `${baseName}_POLE_NUMBERED.${ext}`;
    res.setHeader(
      'Content-Type',
      ext === 'kml'
        ? 'application/vnd.google-earth.kml+xml'
        : 'application/vnd.google-earth.kmz'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
    res.send(result.outputBuffer);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal mengekspor KMZ/KML hasil penomoran.' });
  }
});

function parseCleanOptions(body = {}) {
  let targets = [];
  if (typeof body.targets === 'string') {
    try {
      targets = JSON.parse(body.targets);
    } catch {
      targets = body.targets.split(',').map((s) => s.trim()).filter(Boolean);
    }
  } else if (Array.isArray(body.targets)) {
    targets = body.targets;
  }
  const removeEmptyFolders =
    body.removeEmptyFolders === 'true' || body.removeEmptyFolders === true;
  const resizeIcons =
    body.resizeIcons === 'true' || body.resizeIcons === true;
  const iconScaleFrom = parseFloat(body.iconScaleFrom);
  const iconScaleTo = parseFloat(body.iconScaleTo);
  const iconScaleAll =
    body.iconScaleAll === 'true' || body.iconScaleAll === true;

  return {
    targets,
    mode: body.mode === 'hide' ? 'hide' : 'remove',
    outputFormat: body.outputFormat === 'kml' ? 'kml' : 'kmz',
    removeEmptyFolders,
    resizeIcons,
    iconScaleFrom: Number.isFinite(iconScaleFrom) && iconScaleFrom > 0 ? iconScaleFrom : 0.8,
    iconScaleTo: Number.isFinite(iconScaleTo) && iconScaleTo > 0 ? iconScaleTo : 1.5,
    iconScaleAll,
  };
}

app.post('/api/clean-preview', upload.single('kmzFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File KMZ/KML wajib diunggah.' });
    }
    const { cleanKmzBuffer } = require('./kmzCleaner');
    const result = await cleanKmzBuffer(
      req.file.buffer,
      req.file.originalname,
      parseCleanOptions(req.body)
    );
    res.json({ summary: result.summary, breakdown: result.breakdown });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal memproses pembersihan KMZ.' });
  }
});

app.post('/api/clean-export', upload.single('kmzFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File KMZ/KML wajib diunggah.' });
    }
    const opts = parseCleanOptions(req.body);
    const { cleanKmzBuffer } = require('./kmzCleaner');
    const result = await cleanKmzBuffer(
      req.file.buffer,
      req.file.originalname,
      opts
    );
    const baseName = path
      .basename(req.file.originalname, path.extname(req.file.originalname))
      .replace(/[^\w\- ]+/g, '_');
    const ext = opts.outputFormat === 'kml' ? 'kml' : 'kmz';
    const outName = `${baseName}_CLEAN.${ext}`;

    res.setHeader(
      'Content-Type',
      ext === 'kml'
        ? 'application/vnd.google-earth.kml+xml'
        : 'application/vnd.google-earth.kmz'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
    res.send(result.outBuffer);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal mengekspor KMZ/KML.' });
  }
});

app.post('/api/batch-preview', upload.array('kmzFiles', 500), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal 1 file KMZ/KML.' });
    }
    const { processBatchKmzToCsv } = require('./batchCsvExporter');
    const result = await processBatchKmzToCsv(req.files);
    res.json({
      clusterSummaries: result.clusterSummaries,
      rows: result.rows,
      fatRows: result.fatRows,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal memproses batch KMZ.' });
  }
});

app.post('/api/batch-export', upload.array('kmzFiles', 500), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal 1 file KMZ/KML.' });
    }
    const { processBatchKmzToCsv } = require('./batchCsvExporter');
    const result = await processBatchKmzToCsv(req.files);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Summary_Batch_KMZ.csv"');
    res.send(result.csvBuffer);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal mengekspor CSV batch.' });
  }
});

app.post('/api/batch-fat-export', upload.array('kmzFiles', 500), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal 1 file KMZ/KML.' });
    }
    const { processBatchKmzToCsv } = require('./batchCsvExporter');
    const result = await processBatchKmzToCsv(req.files);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Jarak_FDT_FAT.csv"');
    res.send(result.fatCsvBuffer);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal mengekspor CSV jarak FDT ke FAT.' });
  }
});

function parseSplitOptions(body = {}) {
  const maxHasbelMeters = parseFloat(body.maxHasbelMeters);
  const slackLengthMeters = parseFloat(body.slackLengthMeters);
  const slackIntervalMeters = parseFloat(body.slackIntervalMeters);
  const sparePercent = parseFloat(body.sparePercent);
  const snapToPole =
    body.snapToPole === undefined
      ? true
      : body.snapToPole === 'true' || body.snapToPole === true;
  const outputFormat =
    body.outputFormat === 'kml'
      ? 'kml'
      : body.outputFormat === 'csv'
      ? 'csv'
      : 'kmz';

  return {
    maxHasbelMeters: Number.isFinite(maxHasbelMeters) ? maxHasbelMeters : 3000,
    slackLengthMeters: Number.isFinite(slackLengthMeters) ? slackLengthMeters : 20,
    slackIntervalMeters: Number.isFinite(slackIntervalMeters) ? slackIntervalMeters : 400,
    sparePercent: Number.isFinite(sparePercent) ? sparePercent : 5,
    snapToPole,
    outputFormat,
  };
}

app.post('/api/split-preview', upload.single('kmzFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File KMZ/KML wajib diunggah.' });
    }
    const { splitKmzLinesByHasbel } = require('./kmzLineSplitter');
    const result = await splitKmzLinesByHasbel(
      req.file.buffer,
      req.file.originalname,
      parseSplitOptions(req.body)
    );
    res.json({
      summary: result.summary,
      hasbels: result.hasbels,
      jointClosures: result.jointClosures,
      slackPoints: result.slackPoints,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal memproses split hasbel.' });
  }
});

app.post('/api/split-export', upload.single('kmzFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File KMZ/KML wajib diunggah.' });
    }
    const opts = parseSplitOptions(req.body);
    const { splitKmzLinesByHasbel } = require('./kmzLineSplitter');
    const result = await splitKmzLinesByHasbel(
      req.file.buffer,
      req.file.originalname,
      opts
    );
    const baseName = path
      .basename(req.file.originalname, path.extname(req.file.originalname))
      .replace(/[^\w\- ]+/g, '_');

    if (opts.outputFormat === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}_HASBEL.csv"`);
      return res.send(result.csvBuffer);
    }

    const ext = opts.outputFormat === 'kml' ? 'kml' : 'kmz';
    res.setHeader(
      'Content-Type',
      ext === 'kml'
        ? 'application/vnd.google-earth.kml+xml'
        : 'application/vnd.google-earth.kmz'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}_HASBEL.${ext}"`);
    res.send(result.outBuffer);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal mengekspor hasil split.' });
  }
});

function parseOltFdtOptions(body = {}) {
  const intersectionTolerance = parseFloat(body.intersectionTolerance);
  const deviceSnapMeters = parseFloat(body.deviceSnapMeters);
  const outputFormat = body.outputFormat === 'kmz' ? 'kmz' : 'csv';
  return {
    intersectionTolerance:
      Number.isFinite(intersectionTolerance) && intersectionTolerance >= 0
        ? intersectionTolerance
        : 15.0,
    deviceSnapMeters:
      Number.isFinite(deviceSnapMeters) && deviceSnapMeters > 0
        ? deviceSnapMeters
        : 50.0,
    outputFormat,
  };
}

app.post('/api/oltfdt-analyze', upload.array('kmzFiles', 500), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal 1 file KMZ/KML.' });
    }
    const { calculateOltToFdt } = require('./oltFdtCalculator');
    const result = await calculateOltToFdt(req.files, parseOltFdtOptions(req.body));
    res.json({
      ok: result.ok,
      error: result.error,
      reasons: result.reasons,
      summary: result.summary,
      fileSummaries: result.fileSummaries,
      olts: result.olts,
      intersections: result.intersections,
      results: result.results,
      mapData: result.mapData,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal menghitung jarak OLT ke FDT.' });
  }
});

app.post('/api/oltfdt-export', upload.array('kmzFiles', 500), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal 1 file KMZ/KML.' });
    }
    const opts = parseOltFdtOptions(req.body);
    const { calculateOltToFdt } = require('./oltFdtCalculator');
    const result = await calculateOltToFdt(req.files, opts);

    if (opts.outputFormat === 'kmz') {
      if (!result.kmzBuffer) {
        return res.status(400).json({
          error: result.error || 'Tidak ada jalur yang dapat diekspor ke KMZ.',
        });
      }
      res.setHeader('Content-Type', 'application/vnd.google-earth.kmz');
      res.setHeader('Content-Disposition', 'attachment; filename="Jalur_OLT_FDT.kmz"');
      return res.send(result.kmzBuffer);
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Jarak_OLT_FDT.csv"');
    res.send(result.csvBuffer);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal mengekspor hasil jarak OLT ke FDT.' });
  }
});

app.post('/api/otdr-parse', upload.single('sorFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File OTDR (.sor) wajib diunggah.' });
    }
    const { parseSorBuffer } = require('./sorParser');
    const parsed = parseSorBuffer(req.file.buffer, req.file.originalname);
    res.json(parsed);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal membaca file OTDR .SOR.' });
  }
});

app.post('/api/faultcheck-load-kmz', upload.array('kmzFiles', 500), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal 1 file KMZ/KML.' });
    }
    const { loadFaultCheckNetwork } = require('./faultCheckAnalyzer');
    const network = await loadFaultCheckNetwork(req.files);
    res.json(network);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal membaca data KMZ/KML untuk FaultCheck.' });
  }
});

app.post('/api/faultcheck-analyze', express.json({ limit: '12mb' }), async (req, res) => {
  try {
    const { analyzeFaultCheck } = require('./faultCheckAnalyzer');
    const result = analyzeFaultCheck(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Gagal menganalisis rute FaultCheck.' });
  }
});

app.use((err, req, res, next) => {
  const message =
    err?.code === 'LIMIT_UNEXPECTED_FILE' || err?.code === 'LIMIT_FILE_COUNT'
      ? 'Jumlah file melebihi batas unggahan (maks. 500 file).'
      : err?.code === 'LIMIT_FILE_SIZE'
      ? 'Ukuran file melebihi batas (maks. 50 MB per file).'
      : err?.message || 'Terjadi kesalahan pada server.';
  res.status(400).json({ error: message });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`KMZPro Opname App berjalan di http://localhost:${PORT}`);
  });
}

module.exports = app;
