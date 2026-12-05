import { describe, expect, it } from 'vitest';
import {
  deviceFromUserAgent,
  deviceLabelEs,
  readClientDevice,
  resolveClientDevice,
  storedDevice,
} from '../client-device';
import { readClientOrigin } from '../client-origin';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const IPAD_AS_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

describe('deviceFromUserAgent', () => {
  it('phones and tablets are mobile', () => {
    expect(deviceFromUserAgent(IPHONE)).toBe('mobile');
    expect(deviceFromUserAgent(ANDROID_PHONE)).toBe('mobile');
    expect(deviceFromUserAgent(ANDROID_TABLET)).toBe('mobile');
  });
  it('desktops are desktop', () => {
    expect(deviceFromUserAgent(WINDOWS)).toBe('desktop');
    expect(deviceFromUserAgent(LINUX)).toBe('desktop');
    expect(deviceFromUserAgent(IPAD_AS_MAC)).toBe('desktop');
  });
  it('empty or unknown is null', () => {
    expect(deviceFromUserAgent(null)).toBeNull();
    expect(deviceFromUserAgent('  ')).toBeNull();
    expect(deviceFromUserAgent('curl/8.4.0')).toBeNull();
  });
});

describe('resolveClientDevice', () => {
  it('the hint of our own client wins (an iPad claims to be a Mac)', () => {
    expect(resolveClientDevice({ hint: 'mobile', userAgent: IPAD_AS_MAC })).toBe('mobile');
    expect(resolveClientDevice({ hint: 'DESKTOP', userAgent: IPHONE })).toBe('desktop');
  });
  it('ignores a hint with any other value', () => {
    expect(resolveClientDevice({ hint: 'tablet<script>', userAgent: WINDOWS })).toBe('desktop');
  });
  it('uses the Chromium client hint', () => {
    expect(resolveClientDevice({ chUaMobile: '?1', userAgent: WINDOWS })).toBe('mobile');
    expect(resolveClientDevice({ chUaMobile: '?0', userAgent: 'curl/8' })).toBe('desktop');
  });
  it('null when nothing is conclusive', () => {
    expect(resolveClientDevice({})).toBeNull();
  });
});

describe('request helpers', () => {
  it('readClientDevice and readClientOrigin read the headers', () => {
    const req = new Request('http://x/api', { headers: { 'user-agent': IPHONE, 'x-client-device': 'mobile' } });
    expect(readClientDevice(req.headers)).toBe('mobile');
    expect(readClientOrigin(req).clientDevice).toBe('mobile');
  });
  it('storedDevice drops unknown values; the agent label is Spanish', () => {
    expect(storedDevice('mobile')).toBe('mobile');
    expect(storedDevice('tablet')).toBeNull();
    expect(storedDevice(null)).toBeNull();
    expect(deviceLabelEs('mobile')).toBe('celular');
    expect(deviceLabelEs('desktop')).toBe('computador');
    expect(deviceLabelEs(null)).toBeNull();
  });
});
