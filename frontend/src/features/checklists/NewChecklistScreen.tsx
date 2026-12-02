import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CHECKLIST_TITLE_MAX, type ChecklistDto } from '@/api/checklists';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { ModalSheet } from '@/components/ModalSheet';
import { useCoverTabBar, useLockTabBar } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { normalizeLine } from '@/features/trips/validation';
import { colors, radii, spacing } from '@/theme';

import {
  DialogMessage,
  leaveChecklistDialog,
  useDialogParams,
  useForgetWhenLost,
} from './DialogShell';
import { newChecklistHref } from './hrefs';
import { newListLimit, titleProblem } from './logic';
import { describeChecklistError, LIST_CREATE_UNCERTAIN } from './messages';
import { TEMPLATES, type Template } from './templates';
import { useChecklists } from './useChecklists';
import { useChecklistWrites } from './useChecklistWrites';

function NewChecklistForm({
  tripId,
  lists,
  onLost,
}: {
  tripId: string;
  /** As far as known, for the limits: the server decides. */
  lists: ChecklistDto[] | undefined;
  onLost: () => void;
}) {
  const toast = useToast();
  const writes = useChecklistWrites(tripId);
  const guard = useDiscardGuard(
    { title: 'Discard this checklist?', description: 'What you have typed will be lost.' },
    { returnTo: newChecklistHref(tripId) },
  );
  const { setDirty, setSaving: setGuardSaving } = guard;
  const [template, setTemplate] = useState<Template>(TEMPLATES[0]);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unclear, setUnclear] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A title that is only the template's own is not something the user would lose.
  const dirty = !done && title !== template.title;
  useEffect(() => {
    setDirty(dirty);
  }, [dirty, setDirty]);

  const limit = lists ? newListLimit(lists, template.items.length) : null;

  function choose(value: Template['value']) {
    const next = TEMPLATES.find((t) => t.value === value) ?? TEMPLATES[0];
    // A title typed by hand is kept.
    if (title === template.title) {
      setTitle(next.title);
      setError(null);
    }
    setTemplate(next);
  }

  const close = () => void guard.requestClose(() => leaveChecklistDialog(tripId));

  async function create() {
    if (running.current || limit) return;
    const problem = titleProblem(title, CHECKLIST_TITLE_MAX);
    if (problem) {
      setError(problem);
      return;
    }
    running.current = true;
    setError(null);
    setNotice(null);
    setSaving(true);
    setGuardSaving(true);
    const name = normalizeLine(title);
    const outcome = await writes.createList({
      title: name,
      ...(template.items.length > 0
        ? { items: template.items.map((item) => ({ title: item })) }
        : null),
    });
    running.current = false;
    if (!mounted.current) {
      // The dialog went (another trip, a link): the result is still said.
      if (outcome.kind === 'uncertain') toast.warning(LIST_CREATE_UNCERTAIN);
      else if (outcome.kind === 'failed') toast.error(describeChecklistError(outcome.error));
      return;
    }
    setSaving(false);
    setGuardSaving(false);
    if (outcome.kind === 'done') {
      setDone(true);
      guard.bypassGuard();
      if (guard.navigation.isFocused()) leaveChecklistDialog(tripId);
      toast.success('Checklist created', { description: name });
    } else if (outcome.kind === 'uncertain') {
      setUnclear(true);
      setNotice(LIST_CREATE_UNCERTAIN);
    } else if (outcome.kind === 'unavailable') {
      onLost();
    } else if (outcome.kind === 'failed' || outcome.kind === 'missing') {
      setNotice(describeChecklistError(outcome.error));
    }
  }

  return (
    <ModalSheet
      title="New checklist"
      onClose={close}
      closeDisabled={saving}
      compactFooter
      compactHeader
      footer={
        <FormActions
          cancel={<Button label="Cancel" variant="secondary" onPress={close} inactive={saving} />}
          primary={
            <Button
              label={unclear ? 'Create anyway' : 'Create checklist'}
              onPress={() => void create()}
              loading={saving}
              inactive={Boolean(limit)}
            />
          }
        />
      }
    >
      <View style={styles.body}>
        {notice ? <Banner tone="error" message={notice} /> : null}
        {limit ? <Banner tone="info" message={limit} /> : null}
        <View style={styles.group}>
          <Text variant="label">Start from</Text>
          <ChipGroup
            label="Start from"
            kind="choice"
            options={TEMPLATES.map(({ value, label }) => ({ value, label }))}
            value={template.value}
            onChange={choose}
            disabled={saving}
          />
        </View>
        <TextField
          label="Checklist title"
          value={title}
          onChangeText={(next) => {
            setTitle(next);
            setError(null);
          }}
          error={error}
          editable={!saving}
          returnKeyType="done"
          onSubmitEditing={() => void create()}
        />
        {template.items.length > 0 ? (
          <View style={styles.preview}>
            <Text variant="caption" color="muted">
              {`Included items (${template.items.length}). You can change them afterwards.`}
            </Text>
            <View role="list" aria-label={`Items of ${template.label}`} style={styles.previewItems}>
              {template.items.map((item) => (
                <View key={item} role="listitem" style={styles.previewItem}>
                  <View style={styles.dot} aria-hidden />
                  <Text variant="caption" style={styles.previewText}>
                    {item}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </View>
    </ModalSheet>
  );
}

function NewChecklist({ tripId, userId }: { tripId: string; userId: string | null }) {
  const focused = useIsFocused();
  const [writeLost, setWriteLost] = useState(false);
  const result = useChecklists(tripId, { enabled: focused && !writeLost });
  const lost = writeLost || result.unavailable;
  useForgetWhenLost(tripId, userId, lost);
  if (lost) return <DialogMessage title="New checklist" tripId={tripId} lost />;
  // The form does not wait for the read: only the limits use it.
  return (
    <NewChecklistForm tripId={tripId} lists={result.checklists} onLost={() => setWriteLost(true)} />
  );
}

/** The "New checklist" dialog, over the trip's page. Nothing typed carries to another account. */
export function NewChecklistScreen() {
  useLockTabBar();
  useCoverTabBar();
  const { tripId } = useDialogParams();
  const userId = useAuth().user?.id ?? null;
  return <NewChecklist key={`${userId}:${tripId}`} tripId={tripId} userId={userId} />;
}

const styles = StyleSheet.create({
  body: { gap: spacing.md },
  group: { gap: spacing.sm },
  preview: {
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.infoSoft,
  },
  previewItems: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md },
  previewItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexBasis: 220,
    flexGrow: 1,
    paddingVertical: 2,
  },
  previewText: { flexShrink: 1 },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong },
});
