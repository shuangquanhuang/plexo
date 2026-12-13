#!/usr/bin/env node
/**
 * Multi-connection bonded curl-equivalent (Node fetch) to Leaseweb SG.
 * Binds ranges round-robin across NIC source addresses via undici/dispatcher... 
 * Node fetch can't bind source IP easily — shell out to curl --interface.
 *
 * Usage: node scripts/measure-bonded-sg.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { performance } from 'node:perf_hooks'

const URL = process.env.SG_URL || 'http://speedtest.sin1.sg.leaseweb.net/1000mb.bin'
const SIZE = Number(process.env.SG_BYTES || 1000 * 1024 * 1024)
const NICS = (process.env.SG_NICS || '192.168.1.1,10.0.0.169').split(',').map((s) => s.trim())
const STREAMS_PER_NIC = Number(process.env.SG_STREAMS || 8)
const ROUNDS = Number(process.env.SG_ROUNDS || 3)

function curlRange(iface, start, end, out) {
  return new Promise((resolve, reject) => {
    const args = [
      '-L',
      '--http1.1',
      '--interface',
      iface,
      '-r',
      `${start}-${end}`,
      '-o',
      out,
      URL
    ]
    const child = spawn('curl.exe', args, { stdio: 'ignore' })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`curl exit ${code}`))))
  })
}

async function oneRound(round) {
  const dir = join(tmpdir(), `sg-bond-${process.pid}-r${round}`)
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })

  const totalStreams = NICS.length * STREAMS_PER_NIC
  const part = Math.ceil(SIZE / totalStreams)
  const jobs = []
  let idx = 0
  for (let s = 0; s < totalStreams; s++) {
    const start = s * part
    if (start >= SIZE) break
    const end = Math.min(SIZE, start + part) - 1
    const iface = NICS[s % NICS.length]
    const out = join(dir, `p${s}.bin`)
    jobs.push(curlRange(iface, start, end, out))
    idx++
  }

  const t0 = performance.now()
  await Promise.all(jobs)
  const sec = (performance.now() - t0) / 1000
  let got = 0
  for (const f of readdirSync(dir)) got += statSync(join(dir, f)).size
  rmSync(dir, { recursive: true, force: true })
  return {
    round,
    streams: idx,
    streamsPerNic: STREAMS_PER_NIC,
    nics: NICS,
    bytes: got,
    seconds: Number(sec.toFixed(3)),
    meanMBps: Number((got / (1024 * 1024) / sec).toFixed(2))
  }
}

const results = []
for (let r = 1; r <= ROUNDS; r++) {
  process.stderr.write(`round ${r}/${ROUNDS} (${STREAMS_PER_NIC}/NIC × ${NICS.length})...\n`)
  results.push(await oneRound(r))
}
const best = results.reduce((a, b) => (b.meanMBps > a.meanMBps ? b : a))
const report = { when: new Date().toISOString(), url: URL, size: SIZE, results, best }
console.log(JSON.stringify(report, null, 2))
process.stderr.write(`\nBEST bonded curl mean: ${best.meanMBps} MB/s\n`)
