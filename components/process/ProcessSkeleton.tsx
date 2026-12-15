'use client';

import React from 'react';
import s from './ProcessSkeleton.module.css';

interface ProcessSkeletonProps {
  count?: number;
  className?: string;
}

const ProcessSkeleton: React.FC<ProcessSkeletonProps> = ({ count = 1, className = '' }) => {
  return (
    <>
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className={`ios-process-card ${className}`} aria-hidden>
          <div className='ios-process-card__head'>
            <div
              className='ios-process-card__glyph'
              style={{ background: 'color-mix(in srgb, var(--app-text) 10%, transparent)' }}
            />
            <div style={{ flex: 1 }}>
              <div className={s.skel} style={{ height: 18, width: '55%', marginBottom: 8 }} />
              <div className={s.skel} style={{ height: 12, width: '32%' }} />
            </div>
          </div>
          <div className='ios-process-list' style={{ padding: 8 }}>
            <div className={s.skel} style={{ height: 40, marginBottom: 8 }} />
            <div className={s.skel} style={{ height: 40 }} />
          </div>
        </div>
      ))}
    </>
  );
};

export default ProcessSkeleton;
