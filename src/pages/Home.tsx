import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, ArrowUpRight, Lock } from 'lucide-react';
import { DisabledTools } from '../core/extensions/toolAvailability';
import { Input } from '@unbrn/ui/Input';
import { Button } from '@unbrn/ui/Button';
import { Select } from '@unbrn/ui/Select';
import { Modal } from '@unbrn/ui/Modal';
import { useSettings, PLAIN_BACKGROUND } from '../context/SettingsContext';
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
  const { settings, addRecentTool } = useSettings();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'ALL' | ToolCategoryId>('ALL');
  const [sharedFiles, setSharedFiles] = useState<File[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [playAnimation, setPlayAnimation] = useState(() => !hasPlayedEntrance());

  useEffect(() => {
    if (playAnimation) {
      const timer = setTimeout(() => {
        markEntrancePlayed();
        setPlayAnimation(false);
      }, 2500);
      return () => {
        clearTimeout(timer);
        markEntrancePlayed();
      };
    }
  }, [playAnimation]);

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
        el.scrollIntoView({ behavior: 'smooth' });
      }
      let focusTimer: number | null = null;
      if (searchParams.get('focusSearch')) {
        focusTimer = window.setTimeout(() => searchInputRef.current?.focus(), 150);
      }
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('scroll');
      nextParams.delete('focusSearch');
      setSearchParams(nextParams, { replace: true });
      return () => {
        if (focusTimer !== null) window.clearTimeout(focusTimer);
      };
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        document.getElementById('tools-section')?.scrollIntoView({ behavior: 'smooth' });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const filteredTools = TOOLS.filter((tool) => {
    const matchesSearch =
      tool.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tool.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      CATEGORY_DEFINITIONS[tool.category].label.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory =
      activeCategory === 'ALL' || tool.category === activeCategory;
    return matchesSearch && matchesCategory;
  });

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
              src={settings.backgroundImage}
              fetchPriority="high"
              alt="Hero Background"
              className="hero-photograph"
            />
          )}
          <div className="hero-scrim" />
        </div>

        <div className="hero-content">
          <h1 className="hero-wordmark" aria-label="OpenSuite">
            {'OPENSUITE'.split('').map((char, n) => (
              <span
                key={n}
                className="hero-wordmark-letter"
                style={{ ['--n' as string]: n }}
                aria-hidden="true"
              >
                {char}
              </span>
            ))}
          </h1>

          <h1 className="hero-promise">
            Your daily workflow, <strong>simplified.</strong>
          </h1>

          <p className="hero-reassurance">
            Free to use · No sign-up
          </p>
        </div>
      </section>

      <section id="tools-section" className={`home-tools-container ${playAnimation ? 'play-entrance-anim' : ''}`}>
        {showRecentTools && (
          <div style={{ marginBottom: 22 }}>
            <div
              style={{
                fontSize: 12,
                fontWeight: 600,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: 'rgba(255, 255, 255, 0.45)',
                marginBottom: 10,
              }}
            >
              Recently used
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {recentToolDefs.map((tool) => {
                const Icon = tool.icon;
                const catColor = CATEGORY_DEFINITIONS[tool.category].color;
                return (
                  <div
                    key={tool.id}
                    onClick={() => handleToolClick(tool)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 14px',
                      borderRadius: 999,
                      border: `1px solid color-mix(in srgb, ${catColor} 30%, transparent)`,
                      background: `color-mix(in srgb, ${catColor} 12%, transparent)`,
                      color: '#ffffff',
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: 'pointer',
                    }}
                  >
                    <Icon style={{ width: 15, height: 15, color: catColor }} />
                    <span>{tool.name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 240px', minWidth: 0 }}>
            <Input
              ref={searchInputRef}
              type="text"
              size={2}
              value={searchQuery}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
              placeholder="Search tools"
              leftIcon={<Search size={18} style={{ color: 'rgba(255, 255, 255, 0.4)' }} />}
              kbd="✱ K"
              fullWidth
              accentColor="#ffffff19"
              variant="outlined"
            />
          </div>
          <div style={{ width: 160, flexShrink: 0 }}>
            <Select
              options={[
                { value: 'ALL', label: `All tools (${categoryCounts.ALL})` },
                ...CATEGORY_LIST.map((cat) => ({
                  value: cat.id,
                  label: `${cat.label} (${categoryCounts[cat.id] ?? 0})`,
                })),
              ]}
              value={activeCategory}
              onChange={(val: string) => setActiveCategory(val as 'ALL' | ToolCategoryId)}
              accentColor="#5b5b5b21"
              size={2}
            />
          </div>
        </div>

        <div className="catalog-heading-row">
          <span className="catalog-heading-title">
            {activeCategory === 'ALL' ? 'All tools' : `${CATEGORY_DEFINITIONS[activeCategory].label} tools`}
          </span>
          <span className="catalog-heading-count">
            {filteredTools.length} tools
          </span>
        </div>

        {CATEGORY_LIST.map(({ id, label }) => {
          const tools = filteredTools.filter(tool => tool.category === id);
          if (!tools.length) return null;
          return (
            <section className="tool-catalog-grid" key={id} aria-label={label}>
              {tools.map((tool) => {
                const Icon = tool.icon;
                const reason = disabledTools.get(tool.id);
                const catColor = CATEGORY_DEFINITIONS[tool.category].color;
                const catBg = `color-mix(in srgb, ${catColor} 12%, transparent)`;
                const catBorder = `color-mix(in srgb, ${catColor} 25%, transparent)`;

                return (
                  <div
                    key={tool.id}
                    className="tool-card"
                    role="link"
                    tabIndex={0}
                    aria-disabled={!!reason}
                    aria-label={reason ? tool.name + '. ' + reason : tool.name}
                    onClick={reason ? undefined : () => handleToolClick(tool)}
                    onKeyDown={event => {
                      if (!reason && event.key === 'Enter') handleToolClick(tool);
                    }}
                  >
                    {reason && <span className="tool-lock-overlay" aria-hidden="true">
                      <Lock size={20} style={{ color: catColor }} />
                      {reason}
                    </span>}
                    <div className="tool-card-identity">
                      <div
                        className="tool-card-icon-container"
                        style={{
                          color: catColor,
                          background: catBg,
                          borderColor: catBorder,
                        }}
                      >
                        <Icon style={{ width: 20, height: 20 }} />
                      </div>
                      <div
                        className="tool-card-badge"
                        style={{
                          color: catColor,
                          background: catBg,
                          borderColor: catBorder,
                        }}
                      >
                        <span className="tool-category-name">{CATEGORY_DEFINITIONS[tool.category].label}</span>
                        {reason && <span className="tool-disabled-hint">{reason}</span>}
                        <ArrowUpRight style={{ width: 14, height: 14 }} aria-hidden="true" />
                      </div>
                    </div>

                    <div>
                      <h3 className="tool-card-title" style={{ color: catColor }}>
                        {tool.name}
                      </h3>
                      <p className="tool-card-description">{tool.description}</p>
                    </div>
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
