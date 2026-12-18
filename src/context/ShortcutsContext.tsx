import React, { createContext, useContext, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShortcutsModal } from '../components/ShortcutsModal';

interface ShortcutsContextType {
  openShortcuts: () => void;
  closeShortcuts: () => void;
  isShortcutsOpen: boolean;
}

const ShortcutsContext = createContext<ShortcutsContextType>({
  openShortcuts: () => {},
  closeShortcuts: () => {},
  isShortcutsOpen: false,
});

export const useShortcuts = () => useContext(ShortcutsContext);

export const ShortcutsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isOpen, setIsOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        setIsOpen((prev) => !prev);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (isOpen) {
          setIsOpen(false);
        }
        const isHome = window.location.pathname === '/';
        if (!isHome) {
          e.preventDefault();
          navigate('/?scroll=tools&focusSearch=1');
        }
        return;
      }

      if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setIsOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen, navigate]);

  return (
    <ShortcutsContext.Provider
      value={{
        openShortcuts: () => setIsOpen(true),
        closeShortcuts: () => setIsOpen(false),
        isShortcutsOpen: isOpen,
      }}
    >
      {children}
      <ShortcutsModal opened={isOpen} onClose={() => setIsOpen(false)} />
    </ShortcutsContext.Provider>
  );
};

