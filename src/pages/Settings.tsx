import { InlineAlert } from '../components/InlineAlert';
import { extensions } from '../core/extensions/installed';
import React, { useState } from 'react';
import {
  Check,
  Download,
  Info,
  Minus,
  Play,
} from 'lucide-react';
import { Button } from '@unbrn/ui/Button';
import { Select } from '@unbrn/ui/Select';
import { Slider } from '@unbrn/ui/Slider';
import { Switch } from '../components/Switch';
import { Alert } from '@unbrn/ui/Alert';
import {
  useSettings,
  useBackground,
  BACKGROUND_OPTIONS,
  PLAIN_BACKGROUND,
  type ThumbnailMode,
} from '../context/SettingsContext';
import { clearAllToolChoices } from '../lib/toolChoices';
import { playSwitchSound, previewChime } from '../lib/outputSound';
import { usePwaInstall } from '../lib/pwaInstall';
import { ALERT_THEMES } from '../lib/colorThemes';

const soundPreviews = [
  { label: 'Completion', play: previewChime },
  { label: 'Switch on', play: () => playSwitchSound(true) },
  { label: 'Switch off', play: () => playSwitchSound(false) },
];

export const Settings: React.FC = () => {
  const { settings, updateSetting, resetSettings, clearRecentTools } = useSettings();
  const { isInstalled, canPromptInstall, isIOS, triggerInstall } = usePwaInstall();
  const [showInstallHelp, setShowInstallHelp] = useState(false);

  const handleInstallApp = async () => {
    const outcome = await triggerInstall();
    if (outcome === 'unavailable') {
      setShowInstallHelp((prev) => !prev);
    } else {
      setShowInstallHelp(false);
    }
  };

  const handleReset = () => {
    if (window.confirm('Reset all OpenSuite preferences to default values?')) {
      resetSettings();
    }
  };

  const [historyCleared, setHistoryCleared] = useState(false);
  const handleClearHistory = () => {
    clearRecentTools();
    setHistoryCleared(true);
  };

  const handleRememberRecentTools = (value: boolean) => {
    updateSetting('rememberRecentTools', value);
    // Turning it off should also forget what was already saved.
    if (!value) clearRecentTools();
  };

  const handleRememberToolChoices = (value: boolean) => {
    updateSetting('rememberToolChoices', value);
    // Turning it off should also forget the choices saved so far.
    if (!value) clearAllToolChoices();
  };

  const isPlainActive = settings.backgroundImage === PLAIN_BACKGROUND;
  const background = useBackground(settings);

  return (
    <div style={{ width: '100%', minHeight: '100vh', paddingBottom: '140px' }}>
      <div className="settings-page-wrapper">
        <div className="workflow-page-header">
          <h1 className="workflow-title-large" style={{ color: '#ffffff' }}>
            SETTINGS
          </h1>
          <p className="workflow-subheading">
            Settings stay on this device.
          </p>
        </div>

        <div className="settings-grid">
          <div className="settings-column">
            {extensions.map(({ id, SettingsSection }) => SettingsSection && <SettingsSection key={id} />)}
            <div className="settings-card">
              <div className="settings-card-header">
                <span>Appearance</span>
              </div>

              <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 14 }}>
                <div className="settings-row-info">
                  <h4>Background</h4>
                  <p>Choose a site background.</p>
                </div>
                <div className="background-options">
                  {BACKGROUND_OPTIONS.map((bg) => {
                    const isActive = settings.backgroundImage === bg.src;
                    return (
                      <button
                        key={bg.id}
                        type="button"
                        title={bg.label}
                        aria-label={`Select ${bg.label} background`}
                        aria-pressed={isActive}
                        onClick={() => updateSetting('backgroundImage', bg.src)}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 6,
                          padding: 0,
                          border: 'none',
                          background: 'transparent',
                          cursor: 'pointer',
                        }}
                      >
                        <span
                          style={{
                            width: 40,
                            height: 40,
                            borderRadius: '50%',
                            // Gap between the single border and the circular image:
                            // padding shows the background through, image sits inside it.
                            padding: 4,
                            boxSizing: 'border-box',
                            display: 'block',
                            background: 'transparent',
                            border: isActive ? '2px solid #ffffff' : '2px solid rgba(255, 255, 255, 0.16)',
                            overflow: 'hidden',
                            transition: 'border-color 0.2s ease, transform 0.2s ease, opacity 0.2s ease',
                            opacity: isActive ? 1 : 0.7,
                          }}
                        >
                          <img
                            src={bg.src}
                            alt={bg.label}
                            style={{
                              width: '100%',
                              height: '100%',
                              borderRadius: '50%',
                              objectFit: 'cover',
                              display: 'block',
                            }}
                          />
                        </span>
                        <span
                          style={{
                            fontSize: 11,
                            color: isActive ? '#ffffff' : 'rgba(255, 255, 255, 0.5)',
                            fontWeight: isActive ? 500 : 400,
                            transition: 'color 0.2s ease',
                          }}
                        >
                          {bg.label}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    key="plain"
                    type="button"
                    title="Plain background (no photo)"
                    aria-label="Select plain background with no photo"
                    aria-pressed={isPlainActive}
                    onClick={() => updateSetting('backgroundImage', PLAIN_BACKGROUND)}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 6,
                      padding: 0,
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: '50%',
                        padding: 4,
                        boxSizing: 'border-box',
                        display: 'block',
                        background: 'transparent',
                        border: isPlainActive
                          ? '2px solid #ffffff'
                          : '2px solid rgba(255, 255, 255, 0.16)',
                        overflow: 'hidden',
                        transition: 'border-color 0.2s ease, transform 0.2s ease, opacity 0.2s ease',
                        opacity: isPlainActive ? 1 : 0.7,
                      }}
                    >
                      <span
                        style={{
                          width: '100%',
                          height: '100%',
                          borderRadius: '50%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background:
                            'linear-gradient(145deg, rgba(255, 255, 255, 0.10), rgba(255, 255, 255, 0.03))',
                        }}
                      >
                        <Minus style={{ width: 14, height: 14, color: 'rgba(255, 255, 255, 0.45)' }} />
                      </span>
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        color: isPlainActive ? '#ffffff' : 'rgba(255, 255, 255, 0.5)',
                        fontWeight: isPlainActive ? 500 : 400,
                        transition: 'color 0.2s ease',
                      }}
                    >
                      Plain
                    </span>
                  </button>
                </div>
              </div>

              <div className="settings-divider" />

              <div className="settings-row">
                <div className="settings-row-info">
                  <h4><label htmlFor="animated-background">Animated background</label></h4>
                  <p>{isPlainActive ? 'Choose a background to enable animation.'
                    : background.paused ? 'Paused while reduced motion is enabled.'
                    : 'Add gentle movement to the background.'}</p>
                </div>
                <Switch
                  id="animated-background"
                  disabled={isPlainActive || background.paused}
                  checked={background.animated}
                  onChange={(value: boolean) => updateSetting('animatedBackground', value)}
                  accentColor="#ffffff"
                />
              </div>

              <div className="settings-divider" />

              <div className="settings-row">
                <div className="settings-row-info">
                  <h4><label htmlFor="glass-effect">Glass effect</label></h4>
                  <p>Use translucent panels and soft highlights.</p>
                </div>
                <Switch
                  id="glass-effect"
                  checked={settings.glassEffect}
                  onChange={(value: boolean) => updateSetting('glassEffect', value)}
                  accentColor="#ffffff"
                />
              </div>

              <div className="settings-divider" />

              <div className="settings-row">
                <div className="settings-row-info">
                  <h4>Reduce motion</h4>
                  <p>Limit animations.</p>
                </div>
                <Switch
                  checked={settings.reduceMotion}
                  onChange={(v: boolean) => updateSetting('reduceMotion', v)}
                  accentColor="#ffffff"
                />
              </div>
            </div>

            <div className="settings-card">
              <div className="settings-card-header">
                <span>App</span>
              </div>

              <div className="settings-stacked-field">
                <div className="settings-install-info">
                  <span className="settings-app-logo">
                    <img src="/assets/os.svg" alt="" width="32" height="22" />
                  </span>
                  <div className="settings-row-info">
                    <h4>Install OpenSuite</h4>
                    <p>
                      {isInstalled
                        ? 'OpenSuite is installed. Open it from your home screen or app list.'
                        : 'Install OpenSuite to open it directly from your home screen or app list.'}
                    </p>
                  </div>
                </div>
                {isInstalled ? (
                  <Button
                    fullWidth
                    variant="duo"
                    accentColor={ALERT_THEMES.success.alert}
                    size={2}
                    disabled
                    icon={<Check style={{ width: 14, height: 14 }} />}
                  >
                    Installed
                  </Button>
                ) : (
                  <Button
                    fullWidth
                    variant="duo"
                    accentColor="#ffffff"
                    size={2}
                    onClick={handleInstallApp}
                    icon={<Download style={{ width: 14, height: 14 }} />}
                  >
                    Install
                  </Button>
                )}
              </div>

              {showInstallHelp && !isInstalled && !canPromptInstall && (
                <div style={{ marginTop: 12 }}>
                  <Alert
                    variant="duo"
                    accentColor={ALERT_THEMES.info.alert}
                    icon={<Info />}
                    title={isIOS ? 'Install on iPhone or iPad' : 'Install via browser menu'}
                    description={
                      isIOS
                        ? 'In Safari, tap Share → Add to Home Screen.'
                        : 'Choose Install or Add to Home Screen in your browser menu.'
                    }
                    styles={{
                      root: { padding: '12px 14px', borderRadius: 14 },
                      icon: { marginTop: 1 },
                      title: { fontSize: 13 },
                      description: { fontSize: 12 },
                    }}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="settings-column">
            <div className="settings-card">
              <div className="settings-card-header">
                <span>Files & workflow</span>
              </div>

              <div className="settings-stacked-field">
                <div className="settings-row-info">
                  <h4>Page thumbnails</h4>
                  <p>Auto uses smaller previews above 100 pages.</p>
                </div>
                <div>
                  <Select
                    options={[
                      { value: 'auto', label: 'Auto' },
                      { value: 'always', label: 'Always' },
                      { value: 'never', label: 'Never' },
                    ]}
                    value={settings.thumbnailMode}
                    onChange={(val: any) => updateSetting('thumbnailMode', val as ThumbnailMode)}
                    accentColor="#5b5b5b21"
                    size={2}
                  />
                </div>
              </div>

              <div className="settings-divider" />

              <div className="settings-row">
                <div className="settings-row-info">
                  <h4>Auto-download</h4>
                  <p>Save finished files automatically.</p>
                </div>
                <Switch
                  checked={settings.autoDownload}
                  onChange={(v: boolean) => updateSetting('autoDownload', v)}
                  accentColor="#ffffff"
                />
              </div>

              <div className="settings-divider" />

              <div className="settings-row">
                <div className="settings-row-info">
                  <h4><label htmlFor="sound-effects">Sound Effect</label></h4>
                  <p>Play switch clicks and completion chimes.</p>
                </div>
                <Switch
                  id="sound-effects"
                  checked={settings.soundEffects}
                  onChange={(value: boolean) => updateSetting('soundEffects', value)}
                  accentColor="#ffffff"
                />
              </div>

              <div className="sound-previews" role="group" aria-label="Preview sound effects">
                {soundPreviews.map(({ label, play }) => (
                  <button key={label} type="button" className="sound-preview" onClick={play}
                    aria-label={`Preview ${label.toLowerCase()} sound`}>
                    <span className="sound-play" aria-hidden="true">
                      <Play size={14} fill="currentColor" />
                    </span>
                    {label}
                  </button>
                ))}
                <div className="sound-volume">
                  <label htmlFor="sound-volume">Volume</label>
                  <Slider id="sound-volume" min={0} max={100} step={1} size={1}
                    accentColor="#ffffff" value={settings.soundVolume}
                    onChange={(value: number) => updateSetting('soundVolume', value)} />
                  <output htmlFor="sound-volume">{settings.soundVolume}%</output>
                </div>
              </div>

              <div className="settings-divider" />

              <div className="settings-row">
                <div className="settings-row-info">
                  <h4>Remember tool settings</h4>
                  <p>Never saves files or passwords.</p>
                </div>
                <Switch
                  checked={settings.rememberToolChoices}
                  onChange={handleRememberToolChoices}
                  accentColor="#ffffff"
                />
              </div>
            </div>

            <div className="settings-card">
              <div className="settings-card-header">
                <span>Privacy & storage</span>
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <h4>Remember recent tools</h4>
                  <p>Save shortcuts locally.</p>
                </div>
                <Switch
                  checked={settings.rememberRecentTools}
                  onChange={handleRememberRecentTools}
                  accentColor="#ffffff"
                />
              </div>

              <div className="settings-divider" />

              <div className="settings-row">
                <div className="settings-row-info">
                  <h4>Scrub PDF metadata</h4>
                  <p>Remove author, title and dates.</p>
                </div>
                <Switch
                  checked={settings.scrubMetadata}
                  onChange={(v: boolean) => updateSetting('scrubMetadata', v)}
                  accentColor="#ffffff"
                />
              </div>

              <div className="settings-divider" />

              <div className="settings-stacked-field">
                <div className="settings-row-info">
                  <h4>Recent tool history</h4>
                  <p>Clear recent tools from the home page.</p>
                </div>
                <Button
                  fullWidth
                  variant="duo"
                  accentColor="red"
                  size={2}
                  onClick={handleClearHistory}
                >
                  Clear
                </Button>
                {historyCleared && <InlineAlert kind="success" onClose={() => setHistoryCleared(false)}>Recent tool history cleared.</InlineAlert>}
              </div>
            </div>
          </div>
        </div>

        <div className="settings-footer">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Check style={{ width: 14, height: 14, color: '#34d399' }} />
            <span>All changes saved</span>
          </div>

          <Button
            variant="duo"
            size={1}
            accentColor="#ffffff"
            onClick={handleReset}
          >
            Reset preferences
          </Button>
        </div>
      </div>
    </div>
  );
};
