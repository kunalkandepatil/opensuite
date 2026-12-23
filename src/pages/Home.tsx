import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Search, History, Pin, Lock } from 'lucide-react';
import { DisabledTools } from '../core/extensions/toolAvailability';
import { Select } from '@unbrn/ui/Select';
import { Input } from '@unbrn/ui/Input';
import { Button } from '@unbrn/ui/Button';
import { Modal } from '@unbrn/ui/Modal';
import { useSettings, PLAIN_BACKGROUND, useBackground } from '../context/SettingsContext';
import { hasPlayedEntrance, markEntrancePlayed } from '../utils/entranceState';
import { extensions } from '../core/extensions/installed';
import { TOOLS, type ToolDefinition } from '../registry/tools';
import { CATEGORY_DEFINITIONS, CATEGORY_LIST, type ToolCategoryId } from '../registry/categories';
import { consumeSharedFiles } from '../lib/shareTarget';
import { formatBytes } from '../lib/formatBytes';

export const Home: React.FC = () => {
  const navigate = useNavigate();
  const disabledTools = React.useContext(DisabledTools);
  const [searchParams, setSearchParams] = useSearchParams();
  const { settings, addRecentTool, updateSetting } = useSettings();
  const background = useBackground(settings);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'ALL' | ToolCategoryId>('ALL');
  const [sharedFiles, setSharedFiles] = useState<File[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const focusPin = useRef<string | null>(null);
  const scrollBehavior = settings.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'instant' : 'smooth';
  const [playAnimation] = useState(() => !hasPlayedEntrance() && !searchParams.size);

  useEffect(() => {
    markEntrancePlayed();
  }, []);

  useEffect(() => {
    if (searchParams.get('shared') === '1') {
      navigate('/', { replace: true });
      consumeSharedFiles().then((files) => {
        if (files.length > 0) {
          setSharedFiles(files);
        }
      });
    }
  }, [searchParams, navigate]);

  useEffect(() => {
    if (searchParams.get('scroll') === 'tools' || searchParams.get('focusSearch')) {
      const el = document.getElementById('tools-section');
      if (el) {
        el.scrollIntoView({ behavior: scrollBehavior });
      }
      if (searchParams.get('focusSearch')) searchInputRef.current?.focus({ preventScroll: true });
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('scroll');
      nextParams.delete('focusSearch');
      setSearchParams(nextParams, { replace: true });

    }
  }, [searchParams, setSearchParams, scrollBehavior]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus({ preventScroll: true });
        document.getElementById('tools-section')?.scrollIntoView({ behavior: scrollBehavior });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [scrollBehavior]);

  const filteredTools = TOOLS.filter((tool) => {
    const matchesSearch =
      tool.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tool.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      CATEGORY_DEFINITIONS[tool.category].label.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory =
      activeCategory === 'ALL' || tool.category === activeCategory;
    return matchesSearch && matchesCategory;
  });

  const pinned = settings.pinnedTools
    .map(id => filteredTools.find(tool => tool.id === id))
    .filter((tool): tool is ToolDefinition => !!tool && !disabledTools.has(tool.id));
  const groups = [
    { id: 'pinned', label: 'Pinned tools', tools: pinned },
    ...CATEGORY_LIST.map(({ id, label }) => ({
      id, label, tools: filteredTools.filter(tool => tool.category === id && !pinned.includes(tool)),
    })),
  ];

  const categoryCounts: Record<string, number> = { ALL: TOOLS.length };
  for (const tool of TOOLS) {
    categoryCounts[tool.category] = (categoryCounts[tool.category] ?? 0) + 1;
  }

  const recentToolDefs = settings.rememberRecentTools
    ? settings.recentTools
        .map((id) => TOOLS.find((tool) => tool.id === id))
        .filter((tool): tool is ToolDefinition => !!tool && !disabledTools.has(tool.id))
    : [];
  const showRecentTools =
    recentToolDefs.length > 0 && searchQuery.trim() === '';

  const handleToolClick = (tool: ToolDefinition) => {
    addRecentTool(tool.id);
    navigate(tool.route);
  };

  const handleOpenSharedInTool = (tool: ToolDefinition) => {
    if (sharedFiles.length === 0) return;
    const filesToSend = sharedFiles;
    setSharedFiles([]);
    addRecentTool(tool.id);
    navigate(tool.route, {
      state: { file: filesToSend[0], files: filesToSend },
    });
  };

  const shareTargetTools = sharedFiles.length > 1
    ? TOOLS.filter((t) => t.id === 'merge-pdf')
    : TOOLS.filter((t) => t.acceptsSharedPdf ?? (t.category === 'pdf' || t.id === 'pdf-to-images'));

  return (
    <div className={`home-page-root ${playAnimation ? 'play-entrance-anim' : ''}`} style={{ width: '100%' }}>
      {extensions.map(({ id, HomeAction }) => HomeAction && <HomeAction key={id} />)}
      <section className="hero-section">
        <div className="hero-background-wrapper">
          {settings.backgroundImage !== PLAIN_BACKGROUND && (
            <img
              src={background.src}
              fetchPriority="high"
              alt=""
              className="hero-photograph"
            />
          )}
          <div className="hero-scrim" />
        </div>

        <header className="hero-content">
          <h1 className="hero-wordmark">OpenSuite</h1>
          <p className="hero-promise">Your daily workflow, <strong>simplified.</strong></p>
        </header>
      </section>

      <section id="tools-section" className="home-tools-container">
        <div className="tool-discovery">
          <div className="home-search-wrapper">
            <Input
              ref={searchInputRef}
              type="text"
              size={3}
              value={searchQuery}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
              placeholder="Search tools"
              leftIcon={<Search size={18} style={{ color: 'rgba(255, 255, 255, 0.4)' }} />}
              aria-label="Search tools"
              kbd={/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}
              fullWidth
              classNames={{ container: "discovery-glass" }}
              accentColor="#ffffff28"
              variant="outlined"
            />
            <Select
              size={3}
              variant="outlined"
              accentColor="#ffffff28"
              classNames={{ trigger: "discovery-glass" }}
              options={[{ id: 'ALL', label: 'All tools' }, ...CATEGORY_LIST].map(({ id, label }) => ({
                value: id,
                label: `${label} (${categoryCounts[id] ?? 0})`,
              }))}
              value={activeCategory}
              onChange={setActiveCategory}
            />
          </div>

          {showRecentTools && (
            <div className="recent-tools">
              <span><History size={15} aria-hidden="true" /> Recently used</span>
              {recentToolDefs.map((tool) => {
                const Icon = tool.icon;
                return (
                  <button key={tool.id} type="button" onClick={() => handleToolClick(tool)}>
                    <Icon aria-hidden="true"
                      style={{ width: 16, height: 16, color: CATEGORY_DEFINITIONS[tool.category].color }} />
                    {tool.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {searchQuery && (
          <span className="catalog-result-count" role="status">
            {filteredTools.length} {filteredTools.length === 1 ? 'result' : 'results'}
          </span>
        )}

        {groups.map(({ id, label, tools }) => {
          if (!tools.length) return null;
          return (
            <section className="tool-catalog-grid" key={id} aria-label={label}>
              {tools.map((tool) => {
                const Icon = tool.icon;
                const reason = disabledTools.get(tool.id);
                const catColor = CATEGORY_DEFINITIONS[tool.category].color;
                const isPinned = pinned.includes(tool);
                const pinLabel = (isPinned ? 'Unpin ' : 'Pin ') + tool.name;

                const cardStyle = { '--card-accent': catColor } as React.CSSProperties;
                const content = (
                  <>
                    {reason && <span className="tool-lock-overlay" aria-hidden="true">
                      <Lock size={20} style={{ color: catColor }} />
                      {reason}
                    </span>}
                    <div className="tool-card-identity" aria-hidden="true">
                      <span className="tool-card-icon-container">
                        <Icon style={{ width: 22, height: 22 }} />
                      </span>
                      {reason && <span className="tool-disabled-hint">{reason}</span>}
                    </div>
                    <div>
                      <h3 className="tool-card-title">{tool.name}</h3>
                      <p className="tool-card-description">{tool.description}</p>
                    </div>
                  </>
                );

                return (
                  <div className="tool-card-slot" key={tool.id}>
                    {reason ? (
                      <div className="tool-card" style={cardStyle} role="link"
                        tabIndex={0} aria-disabled="true" aria-label={tool.name + '. ' + reason}>
                        {content}
                      </div>
                    ) : (
                      <Link className="tool-card" style={cardStyle} to={tool.route}
                        aria-label={tool.name}
                        onClick={event => {
                          if (!event.defaultPrevented && event.button === 0 &&
                            !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                            addRecentTool(tool.id);
                          }
                        }}>
                        {content}
                      </Link>
                    )}
                    {!reason && (
                      <button
                        type="button"
                        className="tool-pin"
                        aria-label={'Pin ' + tool.name}
                        aria-pressed={isPinned}
                        title={pinLabel}
                        ref={button => {
                          if (button && focusPin.current === tool.id) {
                            focusPin.current = null;
                            button.focus();
                          }
                        }}
                        onClick={event => {
                          if (event.detail === 0) focusPin.current = tool.id;
                          updateSetting('pinnedTools', isPinned
                            ? settings.pinnedTools.filter(key => key !== tool.id)
                            : [...settings.pinnedTools, tool.id]);
                        }}
                      >
                        <Pin size={17} fill={isPinned ? 'currentColor' : 'none'} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}

        {filteredTools.length === 0 && (
          <div style={{ textAlign: 'center', padding: '48px 0', color: 'rgba(255,255,255,0.4)', fontSize: 14 }}>
            No tools matched your search "{searchQuery}".
          </div>
        )}
        <footer className="home-brand-credit">
          MADE WITH ❤️ BY <a href="https://unbrn.tech/">UNBRN</a>
        </footer>
      </section>

      <Modal
        opened={sharedFiles.length > 0}
        onClose={() => setSharedFiles([])}
        variant="outlined"
        size={2}
        accentColor={CATEGORY_DEFINITIONS.pdf.color}
        title={
          <div style={{ color: '#ffffff', fontWeight: 600 }}>
            Open shared {sharedFiles.length === 1 ? 'PDF' : `${sharedFiles.length} PDFs`}
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 12,
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid rgba(255,255,255,0.08)',
              fontSize: 13,
              color: 'rgba(255,255,255,0.8)',
              display: 'flex',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {sharedFiles.length === 1
                ? sharedFiles[0].name
                : `${sharedFiles.length} PDFs ready to merge`}
            </span>
            <span style={{ color: 'rgba(255,255,255,0.45)', flexShrink: 0 }}>
              {formatBytes(sharedFiles.reduce((acc, f) => acc + f.size, 0))}
            </span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: shareTargetTools.length === 1 ? '1fr' : 'repeat(2, minmax(0, 1fr))',
              gap: 8,
            }}
          >
            {shareTargetTools.map((tool) => {
              const Icon = tool.icon;
              return (
                <Button
                  key={tool.id}
                  variant="duo"
                  accentColor={CATEGORY_DEFINITIONS[tool.category].color}
                  size={2}
                  icon={<Icon style={{ width: 15, height: 15 }} />}
                  onClick={() => handleOpenSharedInTool(tool)}
                  style={{
                    justifyContent: 'flex-start',
                    borderRadius: 12,
                    height: 42,
                    fontSize: 13,
                    fontWeight: 500,
                  }}
                >
                  {tool.name}
                </Button>
              );
            })}
          </div>
        </div>
      </Modal>
    </div>
  );
};
