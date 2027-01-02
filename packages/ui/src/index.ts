// Design System do CRM: tokens, primitivos shadcn reestilizados e componentes
// de domínio. Spec: `docs/specs/design-system.md`.
export { BREAKPOINTS, belowQuery, useBelowBreakpoint, type Breakpoint } from './lib/breakpoints.js';
export { cn } from './lib/cn.js';
// receitas de aparência que o app compõe em layout próprio (moldura de foto, foco, cartão que sobe)
export {
  actionMenu,
  dangerBanner,
  dangerText,
  focusRing,
  liftOnHover,
  mediaFill,
  mediaFrame,
  mobileTouchTarget,
  successBanner,
} from './lib/styles.js';
export { type DateRangePreset, type DateRangeValue, defaultDateRangePresets } from './lib/date-range.js';
export { initials } from './lib/initials.js';
export { pageCount } from './lib/pagination.js';
export { createBrowserPhotoEncoder } from './lib/photo-browser-encoder.js';
export { MAX_CANVAS_PIXELS, reductionSteps, type PhotoSize } from './lib/photo-reduction.js';
export {
  PHOTO_JXL_UNSUPPORTED_MESSAGE,
  PHOTO_NOT_PROCESSED_MESSAGE,
  PhotoProcessingError,
  createPhotoVariantGenerator,
  type PhotoEncoder,
  type PhotoVariant,
  type PhotoVariants,
} from './lib/photo-variants.js';
export * from './primitives/calendar.js';
export * from './primitives/checkbox.js';
export * from './primitives/command.js';
export * from './primitives/dialog.js';
export * from './primitives/input.js';
export * from './primitives/popover.js';
export * from './primitives/select.js';
export * from './primitives/switch.js';
export * from './primitives/tabs.js';
export * from './primitives/textarea.js';
export * from './components/area-input.js';
export * from './components/level-select.js';
export * from './components/async-combobox.js';
export * from './components/audit-timeline.js';
export * from './components/badge.js';
export * from './components/button.js';
export * from './components/card.js';
export * from './components/checklist.js';
export * from './components/commission-editor.js';
export * from './components/compatibility-gauge.js';
export * from './components/confirm-dialog.js';
export * from './components/contact-picker.js';
export * from './components/contact-shortcuts.js';
export * from './components/data-table.js';
export * from './components/date-picker.js';
export * from './components/date-range-picker.js';
export * from './components/document-manager.js';
export * from './components/duplicate-warning.js';
export * from './components/empty-state.js';
export * from './components/entity-form.js';
export * from './components/farm-card.js';
export * from './components/farm-picker.js';
export * from './components/field.js';
export * from './components/icon.js';
export * from './components/icon-button.js';
export * from './components/kanban.js';
export * from './components/file-viewer.js';
export * from './components/media-uploader.js';
export * from './components/selection-bar.js';
export * from './components/money-input.js';
export * from './components/municipality-picker.js';
export * from './components/opportunity-card.js';
export * from './components/pagination.js';
export * from './components/decimal-input.js';
export * from './components/percent-input.js';
export * from './components/phone-input.js';
export * from './components/progress-bar.js';
export * from './components/referral-chain-editor.js';
export * from './components/reorderable-list.js';
export * from './components/search-bar.js';
export * from './components/sidebar-nav.js';
export * from './components/spec-list.js';
export * from './components/stage-stepper.js';
export * from './components/stat-card.js';
export * from './components/tag.js';
export * from './components/tax-id-input.js';
export * from './components/top-bar.js';
export * from './components/upload-status.js';
export * from './components/user-picker.js';
export * from './components/vocabulary-picker.js';
export * from './components/wordmark.js';
export { createUploadQueue, useUploadEntries } from './lib/upload-queue.js';
export type { UploadEntry, UploadOptions, UploadProgress, UploadQueue } from './lib/upload-queue.js';
