'use client';

import { PlayCircle } from '@phosphor-icons/react';
import { bookmarkExcerpt } from '../../../lib/presentation';

type MediaItem = {
  type?: string;
  preview_image_url?: string | null;
  url?: string | null;
};

export function SocialPostThumbnail({
  author,
  text,
  media,
  hasVideo,
}: {
  author: string;
  text: string;
  media?: MediaItem[];
  hasVideo?: boolean;
}) {
  const first = (media ?? []).find(item => item.preview_image_url || item.url);
  const image = first?.preview_image_url || first?.url || null;

  return (
    <div className="social-thumb">
      {image ? (
        <img
          src={image}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
        />
      ) : (
        <div className="social-thumb-text">
          <span className="social-thumb-author">{author ? '@' + author : 'X post'}</span>
          <p>{bookmarkExcerpt(text, 280)}</p>
        </div>
      )}
      {hasVideo && (
        <span className="social-thumb-play" aria-hidden="true">
          <PlayCircle size={42} weight="fill" />
        </span>
      )}
      <span className="social-thumb-platform">X POST</span>
    </div>
  );
}
