import { describe, expect, it } from 'vitest'
import { addressKind, namesInternalHost } from '../capability-local-address.js'

describe('addressKind', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '192.0.2.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', 'fe80::1', 'fe80::1%en0', 'fc00::1', 'fd12:3456::1', 'ff02::1', '2001:db8::1', '2002:7f00:1::', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::10.0.0.1', '::127.0.0.1', 'not-an-address',
  ])('%s 是内网', (address) => { expect(addressKind(address)).toBe('internal') })

  it.each(['1.1.1.1', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '64:ff9b::8.8.8.8'])('%s 是公网', (address) => {
    expect(addressKind(address)).toBe('public')
  })

  it.each(['198.18.0.5', '198.19.255.1', '2001:2::5', '::ffff:198.18.0.5'])('%s 是代理软件给的替身地址', (address) => {
    expect(addressKind(address)).toBe('proxy-stand-in')
  })
})

describe('namesInternalHost', () => {
  it.each([
    'http://localhost/', 'http://LOCALHOST./', 'http://api.localhost/', 'http://printer.local/', 'http://git.internal/', 'http://nas.lan/', 'http://router.home.arpa/', 'http://intranet/',
    'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://１２７.０.０.１/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://198.18.0.5/', 'http://169.254.169.254/latest',
  ])('%s 从名字就能认出', (address) => { expect(namesInternalHost(new URL(address))).toBe(true) })

  it.each(['https://example.com/', 'https://localhost.example.com/', 'https://1.1.1.1/', 'https://[2606:4700::1111]/', 'https://local.dev/'])('%s 放行', (address) => {
    expect(namesInternalHost(new URL(address))).toBe(false)
  })
})
