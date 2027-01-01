// SPDX-License-Identifier: AGPL-3.0-only
// 从 PatternFly 里只取页面用到的样式，生成 public/patternfly.css。先 npm install，再 node tools/pack.cjs
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { PurgeCSS } = require('purgecss'), CleanCSS = require('clean-css');

const ROOT = path.join(__dirname, '..'), PUB = path.join(ROOT, 'public');
const PF = path.join(ROOT, 'node_modules', '@patternfly', 'patternfly');
const { version } = JSON.parse(fs.readFileSync(path.join(PF, 'package.json'), 'utf8'));

const COMPONENTS = [
  'AboutModalBox/about-modal-box', 'Accordion/accordion', 'ActionList/action-list', 'Alert/alert', 'Alert/alert-group', 'Avatar/avatar', 'Badge/badge', 'Backdrop/backdrop', 'Brand/brand', 'Breadcrumb/breadcrumb', 'Button/button', 'Card/card', 'Check/check',
  'ClipboardCopy/clipboard-copy', 'Content/content', 'DescriptionList/description-list', 'DataList/data-list', 'Divider/divider', 'Drawer/drawer', 'EmptyState/empty-state', 'ExpandableSection/expandable-section',
  'FileUpload/file-upload', 'Form/form', 'FormControl/form-control', 'HelperText/helper-text', 'Icon/icon', 'InputGroup/input-group',
  'Label/label', 'Label/label-group', 'List/list', 'Login/login', 'Masthead/masthead', 'Menu/menu', 'MenuToggle/menu-toggle',
  'ModalBox/modal-box', 'MultipleFileUpload/multiple-file-upload', 'Nav/nav', 'NotificationDrawer/notification-drawer', 'Page/page', 'Pagination/pagination', 'Progress/progress', 'ProgressStepper/progress-stepper', 'Radio/radio', 'Skeleton/skeleton',
  'SkipToContent/skip-to-content', 'Spinner/spinner', 'Switch/switch', 'Table/table', 'Table/table-grid', 'Tabs/tabs', 'TabContent/tab-content', 'TextInputGroup/text-input-group',
  'Title/title', 'ToggleGroup/toggle-group', 'Toolbar/toolbar', 'Tooltip/tooltip', 'Wizard/wizard',
];
const LAYOUTS = ['Bullseye/bullseye', 'Flex/flex', 'Gallery/gallery', 'Grid/grid', 'Stack/stack'];
const files = [
  'patternfly-base.css', // 变量、官方重置样式、图标尺寸
  'patternfly-charts.css', // 图表颜色
  ...COMPONENTS.map(f => `components/${f}.css`),
  ...LAYOUTS.map(f => `layouts/${f}.css`),
  'utilities/Text/text.css', 'utilities/Flex/flex.css',
].filter(f => fs.existsSync(path.join(PF, f)) || console.log('没有这个文件，跳过', f));

// 这些样式名是脚本里拼出来的，扫描时看不到，要留着
const KEEP = [/^pf-m-(success|danger|warning|info|green|blue|purple|orange|red|primary|secondary|link|plain|control|block|inline|sm|md|lg|xl|2xl|3xl|error|indeterminate)$/,
  /^pf-m-(gray|orangered|yellow|teal|colorful)$/, /^pf-m-(expanded|collapsed|selected|in-progress|first|prev|next|last)$/, /^pf-m-grid-(md|lg|xl)$/, /^pf-v6-c-(accordion|button|wizard|notification-drawer|progress|progress-stepper|multiple-file-upload|expandable-section|data-list)__/, /hamburger-icon/, /^pf-v6-u-text-color-status-(success|danger)$/];

const NOTICE = `/*!
 * PatternFly ${version}  https://www.patternfly.org  只保留了本页用到的部分，由 tools/pack.cjs 生成，不要手改
 * MIT License
 * Copyright (c) Red Hat, Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation
 * the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
 * to permit persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of
 * the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
 * THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
 * CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
 * IN THE SOFTWARE.
 */
`;

(async () => {
  const pf = files.map(f => fs.readFileSync(path.join(PF, f), 'utf8')).join('\n')
    .replace(/@import[^;]+;/g, '').replace(/@font-face\s*{[^}]*}/g, ''); // 字体用 public/fonts 里的，在 app.css 里引
  // app.css、motion.css 也用到一些变量，跟着一起扫，切开后只留 PatternFly 的部分
  const raw = pf + '\n.zz-keep{}\n' + ['app.css', 'motion.css'].map(f => fs.readFileSync(path.join(PUB, f), 'utf8')).join('\n');
  const content = fs.readdirSync(PUB).filter(f => /\.(html|js)$/.test(f)).map(f => path.join(PUB, f));
  const [out] = await new PurgeCSS().purge({
    content, css: [{ raw }], variables: true, keyframes: true,
    safelist: { standard: ['zz-keep', 'pf-v6-theme-dark', ...KEEP] },
  });
  const min = new CleanCSS({ level: 1, rebase: false }).minify(out.css.split('.zz-keep')[0]);
  if (min.errors.length) throw new Error(min.errors.join('\n'));
  fs.writeFileSync(path.join(PUB, 'patternfly.css'), NOTICE + min.styles + '\n');
  console.log(`PatternFly ${version}：${Math.round(raw.length / 1024)} KB 变成 ${Math.round(min.styles.length / 1024)} KB`);
})().catch(e => { console.error(e); process.exit(1); });
