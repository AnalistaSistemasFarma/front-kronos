'use client';

import React from 'react';
import s from './AnimatedBackground.module.css';

const AnimatedBackground: React.FC = () => {
  return (
    <>
      {/* Background with animated gradient */}
      <div className={s.background} />

      {/* Animated background shapes */}
      <div className={s.shapes}>
        <div className={`${s.shape} ${s.shape1}`}></div>
        <div className={`${s.shape} ${s.shape2}`}></div>
        <div className={`${s.shape} ${s.shape3}`}></div>
        <div className={`${s.shape} ${s.shape4}`}></div>
      </div>
    </>
  );
};

export default AnimatedBackground;
