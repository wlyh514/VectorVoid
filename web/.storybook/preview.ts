import type { Preview } from '@storybook/html-vite';
import { mountAgentation } from '../src/dev/agentation.ts';
import { setLocale, type Locale } from '../src/i18n/index.ts';
import '../src/style.css';
import './storybook.css';

// Mount Agentation toolbar persistently across all Storybook stories.
mountAgentation({
  appName: 'Vector Void Storybook',
});

const preview: Preview = {
  globalTypes: {
    locale: {
      name: 'Locale',
      description: 'Active UI language',
      toolbar: {
        icon: 'globe',
        items: [
          { value: 'en', title: 'English (EN)' },
          { value: 'zh-CN', title: '简体中文 (zh-CN)' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    locale: 'en',
  },
  parameters: {
    layout: 'fullscreen',
    backgrounds: {
      disable: true,
    },
    viewport: {
      options: {
        desktopWide: {
          name: 'Desktop Wide (1440×900)',
          styles: { width: '1440px', height: '900px' },
        },
        laptop: {
          name: 'Laptop (1180×760)',
          styles: { width: '1180px', height: '760px' },
        },
        tablet: {
          name: 'Tablet (820×1024)',
          styles: { width: '820px', height: '1024px' },
        },
        mobile: {
          name: 'Mobile Portrait (390×844)',
          styles: { width: '390px', height: '844px' },
        },
      },
    },
  },
  decorators: [
    (storyFn, context) => {
      const locale = (context.globals['locale'] as Locale | undefined) ?? 'en';
      setLocale(locale);
      return storyFn();
    },
  ],
};

export default preview;
