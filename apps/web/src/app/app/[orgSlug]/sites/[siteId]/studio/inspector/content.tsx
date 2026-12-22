'use client';

import {
  FormField,
  type CasesSection,
  type ContactFormSection,
  type Cta,
  type FaqSection,
  type FeaturesSection,
  type GallerySection,
  type HeroOverlay,
  type Section,
  type SpecsSection,
} from '@mirai/site-schema';
import { useRef, useState, type ReactNode } from 'react';
import type { z } from 'zod';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { useActions } from '../actions';
import { useDoc, useStudio } from '../context';
import { Segmented, SelectField, SwitchField, TextField, VectorField } from '../controls';
import { AssetField, AssetGrid, AssetThumb, useLibrary } from '../library';
import {
  BUTTON_PATH,
  IMAGE_PATH,
  ITEM_PATH,
  OVERLAY_PATH,
  readPath,
  textFieldsOf,
  tidyBreaks,
} from '../model';
import { Popover } from '@/components/Popover';
import { CtaFields, LinkFields, ListFields, newItemId, useSectionEdit, useWords } from './fields';

type Of<T extends Section['type']> = Extract<Section, { type: T }>;
type Item<T> = (item: T, change: (patch: Partial<T>, done: boolean) => void) => ReactNode;

function Text({ section, path }: { section: Section; path: string }) {
  const t = useT();
  const { canEdit } = useStudio();
  const edit = useSectionEdit(section);
  const field = textFieldsOf(section).find((f) => f.path === path);
  const { value, onChange } = edit.text(path);
  return (
    <TextField
      label={t(field?.label ?? 'studio.field.body')}
      multiline={field?.multiline || field?.breaks}
      rows={field?.breaks ? 1 : undefined}
      required={field?.required}
      maxLength={field?.max}
      disabled={!canEdit}
      value={value}
      onChange={(v, done) => onChange(done && field?.breaks ? tidyBreaks(v) : v, done)}
    />
  );
}

/* ---- entries of the lists ---- */

function useItemText<T>(change: (patch: Partial<T>, done: boolean) => void) {
  const { canEdit } = useStudio();
  return (key: keyof T, item: T, optional?: boolean) => ({
    value: (item[key] as string | undefined) ?? '',
    disabled: !canEdit,
    onChange: (v: string, done: boolean) =>
      change({ [key]: v || (optional ? undefined : '') } as Partial<T>, done),
  });
}

type Feature = FeaturesItem;
type FeaturesItem = z.infer<typeof FeaturesSection>['props']['items'][number];
function FeatureFields({ item, change }: { item: Feature; change: Parameters<Item<Feature>>[1] }) {
  const t = useT();
  const text = useItemText(change);
  return (
    <>
      <TextField
        label={t('studio.field.itemTitle')}
        required
        maxLength={200}
        {...text('title', item)}
      />
      <TextField
        label={t('studio.field.itemBody')}
        multiline
        maxLength={1000}
        {...text('body', item)}
      />
    </>
  );
}

type Row = z.infer<typeof SpecsSection>['props']['rows'][number];
function RowFields({ item, change }: { item: Row; change: Parameters<Item<Row>>[1] }) {
  const t = useT();
  const text = useItemText(change);
  return (
    <>
      <TextField
        label={t('studio.field.rowLabel')}
        required
        maxLength={200}
        {...text('label', item)}
      />
      <TextField label={t('studio.field.rowValue')} maxLength={500} {...text('value', item)} />
      <TextField
        label={t('inspector.content.fact')}
        hint={t('inspector.content.factHint')}
        maxLength={120}
        {...text('factKey', item, true)}
      />
    </>
  );
}

type Case = z.infer<typeof CasesSection>['props']['items'][number];
function CaseFields({ item, change }: { item: Case; change: Parameters<Item<Case>>[1] }) {
  const t = useT();
  const { canEdit } = useStudio();
  const { doc } = useDoc();
  const text = useItemText(change);
  return (
    <>
      <TextField
        label={t('studio.field.itemTitle')}
        required
        maxLength={200}
        {...text('title', item)}
      />
      <TextField
        label={t('studio.field.itemBody')}
        multiline
        maxLength={1000}
        {...text('summary', item)}
      />
      <AssetField
        label={t('inspector.content.picture')}
        kind="image"
        value={item.image}
        disabled={!canEdit}
        onChange={(image) => change({ image }, true)}
      />
      <SelectField
        label={t('inspector.link.page')}
        value={item.pageId ?? ''}
        disabled={!canEdit}
        options={[
          { value: '', label: t('common.none') },
          ...doc.pages.map((p) => ({ value: p.id, label: p.title })),
        ]}
        onChange={(id) => change({ pageId: id || undefined }, true)}
      />
    </>
  );
}

type Question = z.infer<typeof FaqSection>['props']['items'][number];
function QuestionFields({
  item,
  change,
}: {
  item: Question;
  change: Parameters<Item<Question>>[1];
}) {
  const t = useT();
  const text = useItemText(change);
  return (
    <>
      <TextField
        label={t('studio.field.question')}
        required
        multiline
        maxLength={200}
        {...text('question', item)}
      />
      <TextField
        label={t('studio.field.answer')}
        multiline
        maxLength={2000}
        {...text('answer', item)}
      />
    </>
  );
}

type Picture = z.infer<typeof GallerySection>['props']['images'][number];
function PictureFields({ item, change }: { item: Picture; change: Parameters<Item<Picture>>[1] }) {
  const t = useT();
  const { canEdit } = useStudio();
  const text = useItemText(change);
  return (
    <>
      <AssetField
        label={t('inspector.content.picture')}
        kind="image"
        required
        value={item.asset}
        disabled={!canEdit}
        onChange={(asset) => asset && change({ asset }, true)}
      />
      <TextField
        label={t('studio.field.caption')}
        maxLength={200}
        {...text('caption', item, true)}
      />
      <TextField
        label={t('inspector.content.alt')}
        hint={t('inspector.content.altHint')}
        maxLength={200}
        {...text('alt', item)}
      />
    </>
  );
}

type Field = z.infer<typeof ContactFormSection>['props']['fields'][number];
const FIELD_TYPES = FormField.shape.type.options;
function FormFieldFields({ item, change }: { item: Field; change: Parameters<Item<Field>>[1] }) {
  const t = useT();
  const { canEdit } = useStudio();
  const text = useItemText(change);
  return (
    <>
      <TextField
        label={t('studio.field.fieldLabel')}
        required
        maxLength={200}
        {...text('label', item)}
      />
      <SelectField
        label={t('inspector.content.fieldType')}
        value={item.type}
        disabled={!canEdit}
        options={FIELD_TYPES.map((v) => ({
          value: v,
          label: t(`inspector.content.fieldTypes.${v}`),
        }))}
        onChange={(type) =>
          change(
            {
              type,
              options:
                type === 'select'
                  ? (item.options ?? [t('inspector.content.optionExample')])
                  : undefined,
            },
            true,
          )
        }
      />
      {item.type === 'select' && (
        <TextField
          label={t('inspector.content.options')}
          hint={t('inspector.content.optionsHint')}
          multiline
          required
          disabled={!canEdit}
          value={(item.options ?? []).join('\n')}
          onChange={(v, done) => {
            const options = v.split('\n').map((x) => x.slice(0, 200));
            // A line that has just been started may still be empty
            change(
              {
                options: done
                  ? options
                      .map((x) => x.trim())
                      .filter(Boolean)
                      .slice(0, 30)
                  : options,
              },
              done,
            );
          }}
        />
      )}
      <SwitchField
        label={t('inspector.content.required')}
        value={item.required}
        disabled={!canEdit}
        onChange={(required) => change({ required }, true)}
      />
    </>
  );
}

/** Words laid over the first section. They are placed on the canvas, or here by numbers. */
function OverlayFields({
  section,
  item,
  change,
}: {
  section: Section;
  item: HeroOverlay;
  change: Parameters<Item<HeroOverlay>>[1];
}) {
  const t = useT();
  const s = useStudio();
  const text = useItemText(change);
  const phone = s.device === 'mobile';
  const box = (phone && item.mobileBox) || item.box;
  const place = (patch: Partial<typeof box>, done: boolean) => {
    const next = { ...box, ...patch };
    const ops = [
      {
        op: 'set_overlay_box' as const,
        pageId: s.pageId,
        sectionId: section.id,
        overlayId: item.id,
        device: s.device,
        box: { ...next, x: Math.min(next.x, 100 - next.w) },
      },
    ];
    if (done) s.commit(ops);
    else s.type(`overlay.${item.id}`, ops);
  };
  return (
    <>
      <TextField
        label={t('studio.field.overlay')}
        required
        maxLength={200}
        {...text('text', item)}
      />
      <Segmented
        label={t('inspector.content.tone')}
        value={item.tone}
        disabled={!s.canEdit}
        options={[
          { value: 'badge', label: t('inspector.content.tones.badge') },
          { value: 'note', label: t('inspector.content.tones.note') },
        ]}
        onChange={(tone) => change({ tone }, true)}
      />
      <VectorField
        label={t('inspector.content.position')}
        disabled={!s.canEdit}
        axes={[
          {
            label: 'X',
            value: box.x,
            min: 0,
            max: 100,
            unit: '%',
            onChange: (x, done) => place({ x }, done),
          },
          {
            label: 'Y',
            value: box.y,
            min: 0,
            max: 100,
            unit: '%',
            onChange: (y, done) => place({ y }, done),
          },
          {
            label: 'W',
            value: box.w,
            min: 5,
            max: 100,
            unit: '%',
            onChange: (w, done) => place({ w }, done),
          },
        ]}
      />
    </>
  );
}

/* ---- the lists themselves ---- */

function Lists({ section }: { section: Section }) {
  const t = useT();
  const words = useWords();
  const { select } = useStudio();
  switch (section.type) {
    case 'hero':
      return (
        <ListFields<HeroOverlay>
          section={section}
          list="overlays"
          title={t('inspector.content.addOverlay')}
          max={6}
          nameOf={(x) => x.text}
          make={() => ({
            id: newItemId(),
            text: words.note,
            tone: 'badge',
            box: { x: 64, y: 4, w: 32 },
          })}
          // Selected at once, so that it can be dragged to its place
          added={(item) =>
            select({
              kind: 'element',
              sectionId: section.id,
              path: `props.overlays[${item.id}].text`,
            })
          }
        >
          {(item, change) => <OverlayFields section={section} item={item} change={change} />}
        </ListFields>
      );
    case 'features':
      return (
        <ListFields<Feature>
          section={section}
          list="items"
          title={t('inspector.content.addItem')}
          max={24}
          nameOf={(x) => x.title}
          make={() => ({ id: newItemId(), title: words.item, body: '' })}
        >
          {(item, change) => <FeatureFields item={item} change={change} />}
        </ListFields>
      );
    case 'specs':
      return (
        <ListFields<Row>
          section={section}
          list="rows"
          title={t('inspector.content.addRow')}
          max={60}
          nameOf={(x) => x.label}
          make={() => ({ id: newItemId(), label: words.row, value: '' })}
        >
          {(item, change) => <RowFields item={item} change={change} />}
        </ListFields>
      );
    case 'cases':
      return (
        <ListFields<Case>
          section={section}
          list="items"
          title={t('inspector.content.addItem')}
          max={40}
          nameOf={(x) => x.title}
          make={() => ({ id: newItemId(), title: words.item, summary: '' })}
        >
          {(item, change) => <CaseFields item={item} change={change} />}
        </ListFields>
      );
    case 'faq':
      return (
        <ListFields<Question>
          section={section}
          list="items"
          title={t('inspector.content.addQuestion')}
          max={40}
          nameOf={(x) => x.question}
          make={() => ({ id: newItemId(), question: words.question, answer: '' })}
        >
          {(item, change) => <QuestionFields item={item} change={change} />}
        </ListFields>
      );
    case 'gallery':
      return <Pictures section={section} />;
    case 'contact_form': {
      const names = new Set(section.props.fields.map((f) => f.name));
      let n = names.size + 1;
      while (names.has(`field_${n}`)) n++;
      return (
        <ListFields<Field>
          section={section}
          list="fields"
          title={t('inspector.content.addField')}
          max={20}
          nameOf={(x) => x.label}
          make={() => ({
            id: newItemId(),
            name: `field_${n}`,
            label: words.field,
            type: 'text',
            required: false,
          })}
        >
          {(item, change) => <FormFieldFields item={item} change={change} />}
        </ListFields>
      );
    }
    default:
      return null;
  }
}

function Pictures({ section }: { section: Of<'gallery'> }) {
  const t = useT();
  const { canEdit } = useStudio();
  const act = useActions();
  const { assets } = useLibrary('image');
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <ListFields<Picture>
        section={section}
        list="images"
        title={t('inspector.content.addPicture')}
        max={40}
        nameOf={(x) =>
          x.caption ||
          x.alt ||
          (assets.find((a) => a.asset.id === x.asset.assetId)?.asset.name ?? '')
        }
        before={(x) => {
          const item = assets.find((a) => a.asset.id === x.asset.assetId);
          return item ? <AssetThumb item={item} /> : null;
        }}
      >
        {(item, change) => <PictureFields item={item} change={change} />}
      </ListFields>
      {canEdit && section.props.images.length < 40 && (
        <button
          ref={button}
          type="button"
          className="vx-addrow"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name="plus" size={14} />
          {t('inspector.content.addPicture')}
        </button>
      )}
      {open && (
        <Popover
          anchor={button}
          side="left"
          label={t('inspector.content.addPicture')}
          onClose={() => setOpen(false)}
          className="vx-pop--wide"
        >
          <AssetGrid
            kind="image"
            onPick={(item) => {
              act.addImages(section.id, [item]);
              setOpen(false);
            }}
            onAdded={(items) => act.addImages(section.id, items)}
          />
        </Popover>
      )}
    </>
  );
}

/* ---- blocks of extensions ---- */

function BlockFields({ section }: { section: Of<'extension_block'> }) {
  const t = useT();
  const { canEdit, extensions } = useStudio();
  const { source, page } = useDoc();
  const edit = useSectionEdit(section);
  const { props } = section;
  const ext = extensions.find((x) => x.extensionId === props.extensionId);
  const block = ext?.blocks.find((b) => b.id === props.blockId);
  const settings = props.settings ?? {};
  const problem: MessageKey | null = !ext
    ? 'inspector.block.missing'
    : ext.effective === 'suspended'
      ? 'inspector.block.suspended'
      : ext.effective !== 'active'
        ? 'inspector.block.disabled'
        : !block
          ? 'inspector.block.gone'
          : null;
  const set = (key: string, value: string | number | boolean | undefined, done = true) =>
    edit.change(
      `settings.${key}`,
      value === undefined || value === '' ? {} : { props: { settings: { [key]: value } } },
      {
        done,
        unset: value === undefined || value === '' ? [`props.settings.${key}`] : undefined,
      },
    );
  return (
    <>
      <p
        className="vx-note"
        data-tone={problem ? 'warn' : undefined}
        role={problem ? 'status' : undefined}
      >
        {problem
          ? t(problem, { name: ext?.name ?? props.extensionId })
          : t('inspector.block.from', { name: ext!.name })}
      </p>
      {block?.settings.map((f) => {
        const v = settings[f.key];
        const label = f.label;
        const row = { label, hint: f.help, disabled: !canEdit };
        if (f.type === 'boolean')
          return (
            <SwitchField key={f.key} {...row} value={v === true} onChange={(x) => set(f.key, x)} />
          );
        if (f.type === 'select')
          return (
            <SelectField
              key={f.key}
              {...row}
              value={v === undefined ? '' : String(v)}
              options={[{ value: '', label: t('inspector.block.choose') }, ...(f.options ?? [])]}
              onChange={(x) => set(f.key, x)}
            />
          );
        return (
          <TextField
            key={f.key}
            {...row}
            multiline={f.type === 'textarea'}
            required={f.required}
            maxLength={f.maxLength}
            value={v === undefined ? '' : String(v)}
            check={
              f.type === 'number'
                ? (x) =>
                    !x ||
                    (Number.isFinite(Number(x)) &&
                      Number(x) >= (f.min ?? -Infinity) &&
                      Number(x) <= (f.max ?? Infinity))
                      ? null
                      : t('inspector.block.number')
                : undefined
            }
            onChange={(x, done) => set(f.key, f.type === 'number' && x ? Number(x) : x, done)}
          />
        );
      })}
      <h4 className="vx-subhead">{t('inspector.block.fallback')}</h4>
      <p className="vx-note">{t('inspector.block.fallbackHint')}</p>
      <Text section={section} path="props.fallback.heading" />
      <Text section={section} path="props.fallback.text" />
      <LinkOrNone
        link={props.fallback.link}
        disabled={!canEdit}
        fallbackPage={(source.pages.find((p) => p.id !== page.id) ?? page).id}
        onChange={(link) =>
          edit.change('fallback.link', link ? { props: { fallback: { link } } } : {}, {
            unset: link ? undefined : ['props.fallback.link'],
          })
        }
      />
    </>
  );
}

function LinkOrNone({
  link,
  onChange,
  disabled,
  fallbackPage,
}: {
  link: Cta | undefined;
  onChange: (link: Cta | undefined) => void;
  disabled: boolean;
  fallbackPage: string;
}) {
  const t = useT();
  const words = useWords();
  return (
    <>
      <SwitchField
        label={t('inspector.button.primary')}
        value={!!link}
        disabled={disabled}
        onChange={(on) =>
          onChange(
            on
              ? { label: words.button, action: { type: 'page', pageId: fallbackPage } }
              : undefined,
          )
        }
      />
      {link && (
        <>
          <TextField
            label={t('inspector.button.label')}
            required
            maxLength={200}
            disabled={disabled}
            value={link.label}
            onChange={(label, done) => done && onChange({ ...link, label })}
          />
          <LinkFields
            action={link.action}
            disabled={disabled}
            onChange={(action) => onChange({ ...link, action })}
          />
        </>
      )}
    </>
  );
}

/* ---- putting it together ---- */

/** Everything a section says. */
export function ContentFields({ section }: { section: Section }) {
  const t = useT();
  const { canEdit } = useStudio();
  const edit = useSectionEdit(section);
  switch (section.type) {
    case 'hero':
      return (
        <>
          <Text section={section} path="props.eyebrow" />
          <Text section={section} path="props.heading" />
          <Text section={section} path="props.subheading" />
          <CtaFields section={section} name="primaryCta" optional />
          <CtaFields section={section} name="secondaryCta" optional />
          <AssetField
            label={t('inspector.content.picture')}
            kind="image"
            value={section.props.media}
            disabled={!canEdit}
            onChange={(media) =>
              edit.change('media', media ? { props: { media } } : {}, {
                unset: media ? undefined : ['props.media'],
              })
            }
          />
          <Lists section={section} />
        </>
      );
    case 'text':
      return (
        <>
          <Text section={section} path="props.heading" />
          <Text section={section} path="props.body" />
        </>
      );
    case 'cta':
      return (
        <>
          <Text section={section} path="props.heading" />
          <Text section={section} path="props.body" />
          <CtaFields section={section} name="primary" />
          <CtaFields section={section} name="secondary" optional />
        </>
      );
    case 'specs':
      return (
        <>
          <Text section={section} path="props.heading" />
          <Lists section={section} />
          <Text section={section} path="props.note" />
        </>
      );
    case 'contact_form':
      return (
        <>
          <Text section={section} path="props.heading" />
          <Text section={section} path="props.body" />
          <SelectField
            label={t('inspector.content.purpose')}
            value={section.props.purpose}
            disabled={!canEdit}
            options={(['inquiry', 'document_request', 'reservation'] as const).map((v) => ({
              value: v,
              label: t(`inspector.content.purposes.${v}`),
            }))}
            onChange={(purpose) => edit.change('purpose', { props: { purpose } })}
          />
          <Lists section={section} />
          <Text section={section} path="props.submitLabel" />
          <TextField
            label={t('inspector.content.success')}
            multiline
            maxLength={500}
            disabled={!canEdit}
            {...edit.text('props.successMessage')}
          />
        </>
      );
    case 'extension_block':
      return <BlockFields section={section} />;
    default:
      return (
        <>
          <Text section={section} path="props.heading" />
          <Lists section={section} />
        </>
      );
  }
}

/** The one thing that is selected inside a section, with everything that belongs to it. */
export function ElementFields({ section, path }: { section: Section; path: string }) {
  const { canEdit } = useStudio();
  const t = useT();
  const edit = useSectionEdit(section);
  const button = BUTTON_PATH.exec(path.replace(/\.label$/, ''));
  if (button) return <CtaFields section={section} name={button[1]!} />;
  if (path === 'props.media' && section.type === 'hero')
    return (
      <AssetField
        label={t('inspector.content.picture')}
        kind="image"
        value={section.props.media}
        disabled={!canEdit}
        onChange={(media) =>
          edit.change('media', media ? { props: { media } } : {}, {
            unset: media ? undefined : ['props.media'],
          })
        }
      />
    );
  const entry = ITEM_PATH.exec(path);
  if (!entry) return <Text section={section} path={path} />;
  const [, list, id] = entry as unknown as [string, string, string];
  const items = readPath(section, `props.${list}`) as { id: string }[];
  const item = items.find((x) => x.id === id);
  if (!item) return null;
  const change = (patch: object, done: boolean) => {
    const next = items.map((x) => (x.id === id ? clean({ ...x, ...patch }) : x));
    edit.change(
      `${list}.${id}.${Object.keys(patch).join('.')}`,
      { props: { [list]: next } },
      { done },
    );
  };
  const any = { item: item as never, change: change as never };
  switch (section.type) {
    case 'hero':
      return <OverlayFields section={section} {...any} />;
    case 'features':
      return <FeatureFields {...any} />;
    case 'specs':
      return <RowFields {...any} />;
    case 'cases':
      return <CaseFields {...any} />;
    case 'faq':
      return <QuestionFields {...any} />;
    case 'gallery':
      return <PictureFields {...any} />;
    case 'contact_form':
      return <FormFieldFields {...any} />;
    default:
      return null;
  }
}

function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** Whether an element is a heading, whose size is set for the whole section. */
export const isHeadingPath = (path: string) => path === 'props.heading';
export const isOverlayPath = (path: string) => OVERLAY_PATH.test(path);
export const isImagePath = (path: string) => IMAGE_PATH.test(path);
