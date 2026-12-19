import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 10000);
const HOST = '0.0.0.0';
const ENGINE_PATH = process.env.STOCKFISH_PATH || '/usr/games/stockfish';
const MAX_CONCURRENT = Math.max(1, Math.min(8, Number(process.env.MAX_CONCURRENT_ANALYSES || 3)));
let activeAnalyses = 0;

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  res.end(body);
}

function isPlausibleFen(fen) {
  if (typeof fen !== 'string' || fen.length > 200 || /[\r\n]/.test(fen)) return false;
  const parts = fen.trim().split(/\s+/);
  if (parts.length !== 6) return false;
  const [board, turn, castling, enPassant, halfmove, fullmove] = parts;
  if (!/^[prnbqkPRNBQK1-8/]+$/.test(board)) return false;
  if (!/^[wb]$/.test(turn)) return false;
  if (!/^(?:K?Q?k?q?|-)$/.test(castling)) return false;
  if (!/^(?:-|[a-h][36])$/.test(enPassant)) return false;
  if (!/^\d{1,4}$/.test(halfmove) || !/^\d{1,4}$/.test(fullmove)) return false;
  return true;
}

function parseEngineScore(line) {
  const cp = line.match(/\bscore cp (-?\d+)/);
  if (cp) return Number(cp[1]) / 100;
  const mate = line.match(/\bscore mate (-?\d+)/);
  if (mate) {
    const n = Number(mate[1]);
    return Math.sign(n || 1) * (9.5 - Math.min(4, Math.abs(n) * 0.1));
  }
  return null;
}

function analyseWithStockfish({ fen, depth, skill }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(ENGINE_PATH, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      reject(new Error(`Could not start Stockfish: ${error.message}`));
      return;
    }

    let buffer = '';
    let lastScore = null;
    let settled = false;
    let phase = 'uci';
    const watchdog = setTimeout(() => fail(new Error('Stockfish analysis timed out.')), 50000);

    function send(command) {
      if (!child.stdin.destroyed) child.stdin.write(command + '\n');
    }

    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      resolve(result);
      try { send('quit'); } catch { /* process may already be closing */ }
      const killer = setTimeout(() => child.kill('SIGKILL'), 1500);
      killer.unref();
    }

    function fail(error) {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      try { child.kill('SIGKILL'); } catch { /* ignore cleanup errors */ }
      reject(error);
    }

    child.on('error', (error) => fail(new Error(`Stockfish could not launch: ${error.message}`)));
    child.on('close', (code) => {
      if (!settled) fail(new Error(`Stockfish stopped unexpectedly (exit ${code ?? 'unknown'}).`));
    });
    child.stderr.on('data', () => { /* engine diagnostics are intentionally not sent to the browser */ });
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;

        if (phase === 'uci' && line === 'uciok') {
          phase = 'ready';
          send('setoption name Threads value 1');
          send('setoption name Hash value 48');
          send(`setoption name Skill Level value ${skill}`);
          send('isready');
        } else if (phase === 'ready' && line === 'readyok') {
          phase = 'search';
          send(`position fen ${fen}`);
          send(`go depth ${depth}`);
        } else if (phase === 'search' && line.startsWith('info ')) {
          const score = parseEngineScore(line);
          if (score !== null) lastScore = score;
        } else if (phase === 'search' && line.startsWith('bestmove ')) {
          const bestmove = line.split(/\s+/)[1] || '0000';
          finish({ cp: lastScore ?? 0, bestmove });
        }
      }
    });

    send('uci');
  });
}

async function readJson(req, limit = 4096) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Request body is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }); }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/api/status') {
    try {
      await access(ENGINE_PATH, constants.X_OK);
      return sendJson(res, 200, { ready: true, engine: 'Stockfish server engine' });
    } catch {
      return sendJson(res, 503, { ready: false, error: 'The server engine is not installed or executable.' });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/analyze') {
    let input;
    try { input = await readJson(req); }
    catch (error) { return sendJson(res, error.status || 400, { error: error.message }); }

    if (!isPlausibleFen(input?.fen)) return sendJson(res, 400, { error: 'Invalid chess position (FEN).' });
    if (activeAnalyses >= MAX_CONCURRENT) {
      return sendJson(res, 429, { error: 'The engine is busy. Please try again in a moment.' });
    }

    const depth = Math.max(8, Math.min(15, Number.isInteger(input.depth) ? input.depth : 11));
    const skill = Math.max(0, Math.min(20, Number.isInteger(input.skill) ? input.skill : 10));
    activeAnalyses++;
    try {
      const result = await analyseWithStockfish({ fen: input.fen, depth, skill });
      return sendJson(res, 200, result);
    } catch (error) {
      return sendJson(res, 503, { error: error.message || 'Engine analysis failed.' });
    } finally {
      activeAnalyses--;
    }
  }

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    try {
      const html = await readFile(path.join(__dirname, 'index.html'));
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': Buffer.byteLength(html, 'utf8'),
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff'
      });
      return res.end(html);
    } catch {
      return sendJson(res, 500, { error: 'The chess website file is missing.' });
    }
  }

  sendJson(res, 404, { error: 'Not found.' });
});

server.listen(PORT, HOST, () => {
  console.log(`Chess Move Lab server listening on ${HOST}:${PORT}`);
  console.log(`Stockfish engine: ${ENGINE_PATH}`);
});
