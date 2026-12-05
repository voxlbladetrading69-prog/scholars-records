import React from 'react';
import { ImageIcon } from 'lucide-react';

/*
 * Photos used on the public pages. Until a real photo is added, a labelled placeholder shows
 * which shot belongs there (see "UI Redesign Brief.md", section 6).
 * To add one: put the processed file in app/public/photos/ and set its src below.
 * Photos from the university's Facebook page are used with permission; their watermark is kept.
 */
export const PHOTOS = {
  hero: { src: '/photos/hero.webp', alt: 'A campus building with a Welcome Home banner across its front', label: 'Hero photo', hint: 'Campus building or walkway, daylight · landscape 2400 × 1600' },
  auth: { src: '/photos/auth.webp', alt: 'A campus building at night', label: 'Sign-in side photo', hint: 'Campus scene · portrait 1200 × 1600' },
  office: { src: '/photos/office.webp', alt: 'The campus library with empty tables, chairs and bookshelves', label: 'Office photo', hint: 'Office counter or service window · 1600 × 1200' },
  documents: { src: null, alt: 'Envelope, folder and a blank certificate on a desk', label: 'Documents photo', hint: 'Blank certificate, envelope, stamp · 1600 × 1200' },
  graduation: { src: '/photos/graduation.webp', alt: 'Graduates in maroon gowns and caps, seen from behind', label: 'Graduation photo', hint: 'Caps in the air, from behind · 2400 × 1200' },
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
