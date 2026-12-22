import { SlidersHorizontal } from 'lucide-react';
import { useId } from 'react';
import { useDisclosure } from '../../hooks/useDisclosure';
import { cx } from '../../utils/classNames';
import { Button } from '../Button';
import { FormField } from '../FormField';
import { SegmentedControl } from '../SegmentedControl';
import { Select } from '../Select';
import type { ComposerSetting, ComposerSettings as ComposerSettingsConfig } from './types';

const renderSetting = (setting: ComposerSetting) => {
  if (setting.kind === 'segmented') {
    return (
      <SegmentedControl
        key={setting.id}
        legend={setting.label}
        showLegend
        size="sm"
        options={setting.options}
        value={setting.value}
        disabled={setting.disabled}
        onChange={setting.onChange}
      />
    );
  }
  return (
    <FormField key={setting.id} label={setting.label} hint={setting.hint} className="composer__setting">
      {(control) => (
        <Select
          {...control}
          name={setting.id}
          size="sm"
          options={setting.options}
          value={setting.value}
          disabled={setting.disabled}
          onChange={(event) => setting.onChange(event.target.value)}
        />
      )}
    </FormField>
  );
};

interface ComposerSettingsProps {
  settings: ComposerSettingsConfig;
}

/** Internal: options row with a disclosure toggle on small screens. */
export const ComposerSettings = ({ settings }: ComposerSettingsProps) => {
  const disclosure = useDisclosure(false);
  const panelId = useId();

  return (
    <div className="composer__footer">
      {/* Visible only below --breakpoint-md (token): the options start collapsed there. */}
      <Button
        variant="ghost"
        size="sm"
        icon={SlidersHorizontal}
        truncate
        className="composer__settings-toggle"
        aria-expanded={disclosure.open}
        aria-controls={panelId}
        onClick={disclosure.toggle}
      >
        <span className="sr-only">{settings.toggleLabel}: </span>
        {settings.summary}
      </Button>
      <div id={panelId} className={cx('composer__settings', disclosure.open && 'composer__settings--open')}>
        {settings.fields.map(renderSetting)}
      </div>
    </div>
  );
};
