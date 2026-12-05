import React from 'react';
import { ImageIcon } from 'lucide-react';

/*
 * Photos used on the public pages. Until a real photo is added, a labelled placeholder shows
 * which shot belongs there (see "UI Redesign Brief.md", section 6).
 * To add one: put the processed file in app/public/photos/ and set its src below.
 */
export const PHOTOS = {
  hero: { src: null, alt: 'Campus walkway in daylight', label: 'Hero photo', hint: 'Campus building or walkway, daylight · landscape 2400 × 1600' },
  auth: { src: null, alt: 'Campus scene', label: 'Sign-in side photo', hint: 'Campus scene · portrait 1200 × 1600' },
  office: { src: null, alt: 'The office service counter', label: 'Office photo', hint: 'Office counter or service window · 1600 × 1200' },
  documents: { src: null, alt: 'Envelope, folder and a blank certificate on a desk', label: 'Documents photo', hint: 'Blank certificate, envelope, stamp · 1600 × 1200' },
  graduation: { src: null, alt: 'Graduates tossing their caps', label: 'Graduation photo', hint: 'Caps in the air, from behind · 2400 × 1200' },
};

export function PhotoSlot({ name, className = '', children }) {
  const photo = PHOTOS[name];
  return (
    <div className={`photo-slot ${photo.src ? 'has-photo' : 'is-placeholder'} ${className}`}>
      {photo.src
        ? <img src={photo.src} alt={photo.alt} loading={name === 'hero' ? 'eager' : 'lazy'} decoding="async" />
        : (
          <div className="photo-slot-placeholder" role="img" aria-label={`${photo.label} placeholder`}>
            <ImageIcon aria-hidden="true" />
            <strong>{photo.label}</strong>
            <span>{photo.hint}</span>
          </div>
        )}
      {children}
    </div>
  );
}
