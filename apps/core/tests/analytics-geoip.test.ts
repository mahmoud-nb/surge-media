import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { COUNTRY_UNKNOWN } from '#shared/utils/analytics'
import { createGeoipReader } from '../server/lib/analytics/geoip'
import { addressBytes, MmdbError, openCountryDatabase } from '../server/lib/analytics/mmdb'
import { buildMmdb, country, type FixtureOptions } from './fixtures/mmdb'

const NETWORKS = {
  '192.0.2.0/24': country('FR'),
  '198.51.100.0/25': country('BE'),
  '198.51.100.128/25': { map: { registered_country: { map: { iso_code: 'CA' } } } },
  '203.0.113.7/32': { map: { country: 'US', country_name: 'United States' } },
  '2001:db8:1::/48': country('CH'),
}

describe('adresses', () => {
  it('IPv4, IPv6 abrégée, zone, IPv4 écrite en IPv6', () => {
    expect([...addressBytes('192.0.2.7')!]).toEqual([192, 0, 2, 7])
    expect([...addressBytes('2001:db8::1')!]).toEqual([0x20, 1, 0x0D, 0xB8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
    expect([...addressBytes('::')!]).toEqual(Array(16).fill(0))
    expect([...addressBytes('fe80::1%eth0')!].slice(0, 2)).toEqual([0xFE, 0x80])
    expect([...addressBytes('::ffff:192.0.2.7')!]).toEqual([192, 0, 2, 7])
    expect([...addressBytes('::ffff:c000:207')!]).toEqual([192, 0, 2, 7])
    expect([...addressBytes('64:ff9b::192.0.2.7')!].slice(-4)).toEqual([192, 0, 2, 7])
    for (const invalid of ['', 'localhost', '192.0.2', '2001:db8::1::2', '192.0.2.7:443']) expect(addressBytes(invalid)).toBeNull()
  })
})

describe('base MMDB', () => {
  it.each<FixtureOptions>([
    { recordSize: 24, ipVersion: 6 },
    { recordSize: 28, ipVersion: 6 },
    { recordSize: 32, ipVersion: 6 },
  ])('pays d\'une adresse ($recordSize bits, IPv$ipVersion)', (options) => {
    const database = openCountryDatabase(buildMmdb(NETWORKS, options))
    expect(database.type).toBe('Test-Country')
    expect(database.builtAt).toBe(Date.UTC(2026, 11, 1))
    expect(database.country('192.0.2.200')).toBe('FR')
    expect(database.country('::ffff:192.0.2.200')).toBe('FR')
    expect(database.country('198.51.100.1')).toBe('BE')
    // Pays d'enregistrement à défaut, puis champs à plat (IPinfo).
    expect(database.country('198.51.100.200')).toBe('CA')
    expect(database.country('203.0.113.7')).toBe('US')
    expect(database.country('2001:db8:1:2::3')).toBe('CH')
    expect(database.country('203.0.113.8')).toBeNull()
    expect(database.country('2001:db8:2::1')).toBeNull()
    expect(database.country('10.0.0.1')).toBeNull()
    expect(database.country('nope')).toBeNull()
  })

  it('base IPv4 seule : pas de pays pour une IPv6', () => {
    const database = openCountryDatabase(buildMmdb({ '192.0.2.0/24': country('FR') }, { ipVersion: 4, recordSize: 28 }))
    expect(database.country('192.0.2.1')).toBe('FR')
    expect(database.country('2001:db8::1')).toBeNull()
  })

  it('pointeurs, textes longs, tableaux, booléens et nombres autour du pays', () => {
    const database = openCountryDatabase(buildMmdb({
      '192.0.2.0/24': { map: { names: ['a'.repeat(300), 'b'.repeat(40)], eu: true, off: false, lat: { double: 48.85 }, big: 2n ** 70n, zero: 0, country: { map: { iso_code: 'fr' } } } },
      '198.51.100.0/24': { pointer: 0 },
    }))
    expect(database.country('192.0.2.1')).toBe('FR')
    expect(database.country('198.51.100.1')).toBe('FR')
  })

  it('valeurs qui ne sont pas un code à deux lettres : pas de pays', () => {
    const database = openCountryDatabase(buildMmdb({ '192.0.2.0/24': { map: { country: 'France' } }, '198.51.100.0/24': 'FR', '203.0.113.0/24': { map: {} } }))
    for (const address of ['192.0.2.1', '198.51.100.1', '203.0.113.1']) expect(database.country(address)).toBeNull()
  })

  it('pointeur en boucle : pas de pays, sans bloquer', () => {
    const database = openCountryDatabase(buildMmdb({ '192.0.2.0/24': { pointer: 0 } }))
    expect(database.country('192.0.2.1')).toBeNull()
  })

  it('fichier qui n\'est pas une base, tronqué ou d\'une autre version', () => {
    expect(() => openCountryDatabase(Buffer.from('not a database'))).toThrow(MmdbError)
    expect(() => openCountryDatabase(Buffer.alloc(0))).toThrow(MmdbError)
    expect(() => openCountryDatabase(buildMmdb(NETWORKS, { metadata: { binary_format_major_version: 3 } }))).toThrow('version')
    expect(() => openCountryDatabase(buildMmdb(NETWORKS, { metadata: { record_size: 20 } }))).toThrow('metadata')
    const whole = buildMmdb(NETWORKS)
    expect(() => openCountryDatabase(whole.subarray(whole.length / 2))).toThrow(MmdbError)
    expect(() => openCountryDatabase(whole.subarray(0, whole.length - 20))).toThrow(MmdbError)
  })
})

describe('lecteur', () => {
  let folder: string
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'surge-geoip-'))
  })
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  it('sans variable : rien n\'est compté', async () => {
    const reader = createGeoipReader('  ')
    await reader.refresh()
    expect(reader.country('192.0.2.1')).toBeNull()
    expect(reader.status()).toEqual({ state: 'off', type: null, builtAt: null })
  })

  it('charge, relit un fichier changé, garde la base précédente si la nouvelle est illisible', async () => {
    const warnings: string[] = []
    const file = join(folder, 'country.mmdb')
    const reader = createGeoipReader(file, message => warnings.push(message))
    await reader.refresh()
    await reader.refresh()
    expect(reader.status().state).toBe('missing')
    expect(warnings).toHaveLength(1)
    expect(reader.country('192.0.2.1')).toBeNull()

    writeFileSync(file, buildMmdb({ '192.0.2.0/24': country('FR') }))
    await reader.refresh()
    expect(reader.status()).toEqual({ state: 'ready', type: 'Test-Country', builtAt: Date.UTC(2026, 11, 1) })
    expect(reader.country('192.0.2.1')).toBe('FR')
    expect(reader.country('10.0.0.1')).toBe(COUNTRY_UNKNOWN)
    expect(reader.country(undefined)).toBe(COUNTRY_UNKNOWN)

    writeFileSync(file, buildMmdb({ '192.0.2.0/24': country('BE') }))
    utimesSync(file, new Date(), new Date(Date.now() + 5000))
    await reader.refresh()
    expect(reader.country('192.0.2.1')).toBe('BE')

    writeFileSync(file, 'half a download')
    await reader.refresh()
    expect(reader.country('192.0.2.1')).toBe('BE')
    expect(reader.status().state).toBe('ready')
    rmSync(file)
    await reader.refresh()
    expect(reader.country('192.0.2.1')).toBe('BE')
    expect(warnings).toHaveLength(3)
  })

  it('fichier illisible dès le départ', async () => {
    const file = join(folder, 'bad.mmdb')
    writeFileSync(file, 'nope')
    const reader = createGeoipReader(file)
    await reader.refresh()
    expect(reader.status().state).toBe('invalid')
    expect(reader.country('192.0.2.1')).toBeNull()
  })

  it('un dossier à la place du fichier : base absente', async () => {
    const reader = createGeoipReader(folder)
    await reader.refresh()
    expect(reader.status().state).toBe('missing')
  })
})
