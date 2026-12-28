/**
 * The profile photo is either an external URL that the person typed or something the app manages
 * (the avatar route, an embedded image). Only the first belongs in the URL field of the profile.
 */
export function externalPhotoUrl(image: string | null | undefined): string {
  const value = (image ?? '').trim();
  if (!/^https?:\/\//i.test(value)) return '';
  try {
    return new URL(value).href ? value : '';
  } catch {
    return '';
  }
}

/** The new photo to save, or null when the person left the field as it was (or empty): the photo stays. */
export function changedPhotoUrl(typed: string, current: string | null | undefined): string | null {
  const value = typed.trim();
  return value && value !== externalPhotoUrl(current) ? value : null;
}
