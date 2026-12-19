import React from 'react';
import { NavLink } from 'react-router-dom';
import { NavHomeIcon, NavAboutIcon, NavSettingsIcon } from './icons/NavIcons';

const links = [
  { to: '/', label: 'Home', Icon: NavHomeIcon },
  { to: '/about', label: 'About', Icon: NavAboutIcon },
  { to: '/settings', label: 'Settings', Icon: NavSettingsIcon },
];

export const FloatingNav: React.FC = () => {
  return (
    <nav className="floating-nav-wrapper" aria-label="Primary navigation">
      <div className="floating-nav-container">
        <span className="floating-nav-indicator" aria-hidden="true" />
        {links.map(({ to, label, Icon }) => (
          <NavLink key={to} to={to} end className="floating-nav-btn">
            <Icon />
            {label}
          </NavLink>
        ))}
      </div>

      {/* Extension slot for contextual actions (e.g. mobile options circle) */}
      <div id="floating-nav-extra-slot" className="floating-nav-extra-slot" />
    </nav>
  );
};
