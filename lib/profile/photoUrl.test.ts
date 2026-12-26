import { describe, expect, it } from 'vitest';
import { changedPhotoUrl, externalPhotoUrl } from './photoUrl';

const OWN = '/api/avatar/user/u-1?v=1700000000000';
const EXTERNAL = 'https://example.com/photo.png';

describe('profile photo URL', () => {
  it('shows only external URLs in the field', () => {
    expect(externalPhotoUrl(EXTERNAL)).toBe(EXTERNAL);
    for (const image of [OWN, 'data:image/png;base64,AAAA', 'http://', '', null, undefined]) expect(externalPhotoUrl(image)).toBe('');
  });

  it('saves nothing when the field was not touched or is empty', () => {
    expect(changedPhotoUrl('', OWN)).toBeNull();
    expect(changedPhotoUrl(EXTERNAL, EXTERNAL)).toBeNull();
    expect(changedPhotoUrl('  ', EXTERNAL)).toBeNull();
  });

  it('saves a new URL', () => {
    expect(changedPhotoUrl(` ${EXTERNAL} `, OWN)).toBe(EXTERNAL);
  });
});
