import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  ITEM_TITLE_MAX,
  type ChecklistDto,
  type ChecklistItemDto,
  type ItemChanges,
} from '@/api/checklists';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { LoadError } from '@/components/LoadError';
import { ModalSheet } from '@/components/ModalSheet';
import { useCoverTabBar, useLockTabBar } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { memberName } from '@/features/members/memberName';
import { useMembers } from '@/features/members/useMembers';
import { deletedWhileEditing } from '@/features/realtime/messages';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { normalizeLine } from '@/features/trips/validation';
import { spacing } from '@/theme';

import {
  DialogMessage,
  leaveChecklistDialog,
  useDialogParams,
  useForgetWhenLost,
} from './DialogShell';
import { editItemHref } from './hrefs';
import { titleProblem } from './logic';
import { describeChecklistError, SAVE_UNCERTAIN } from './messages';
import { useChecklists } from './useChecklists';
import { useChecklistWrites } from './useChecklistWrites';

/** The chip for nobody: no account id is empty. */
const NOBODY = '';

type Values = { title: string; assignee: string };

const valuesOf = (item: ChecklistItemDto): Values => ({
  title: item.title,
  assignee: item.assigneeUserId ?? NOBODY,
});

const CHANGED_MESSAGE =
  'Someone else changed this item. What you had not touched is up to date; check, then save again.';
const ASSIGNEE_GONE_MESSAGE =
  'The person you chose is no longer on this trip. Choose someone else, then save.';

function EditItemForm({
  tripId,
  listId,
  userId,
  first,
  latest,
  gone,
  onLost,
}: {
  tripId: string;
  listId: string;
  userId: string | null;
  /** The item as it was when the dialog opened. */
  first: ChecklistItemDto;
  /** As last read. */
  latest: ChecklistItemDto | undefined;
  gone: boolean;
  onLost: () => void;
}) {
  const toast = useToast();
  const focused = useIsFocused();
  const writes = useChecklistWrites(tripId);
  const members = useMembers(tripId, { enabled: focused });
  const guard = useDiscardGuard(
    { title: 'Discard changes?', description: 'Your unsaved changes to this item will be lost.' },
    { returnTo: editItemHref(tripId, listId, first.id) },
  );
  const { setDirty, setSaving: setGuardSaving } = guard;
  /** What the fields are based on: the version a save is checked against. */
  const [base, setBase] = useState({ ...valuesOf(first), version: first.version });
  const [values, setValues] = useState<Values>(() => valuesOf(first));
  const [changed, setChanged] = useState(false);
  const [assigneeGone, setAssigneeGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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

  /** The user asked for the newer version, or a refusal calls for it. */
  const [follow, setFollow] = useState(false);
  const newer = latest !== undefined && latest.version > base.version;
  // A newer version is only taken when asked for: untouched fields follow, what was typed stays.
  if (!saving && !done && follow && latest && newer) {
    setFollow(false);
    const now = valuesOf(latest);
    const typed = values.title !== base.title || values.assignee !== base.assignee;
    setValues({
      title: values.title === base.title ? now.title : values.title,
      assignee: values.assignee === base.assignee ? now.assignee : values.assignee,
    });
    setBase({ ...now, version: latest.version });
    if (typed) setChanged(true);
  }
  // A person chosen here and then gone from the trip cannot be sent.
  const list = members.data;
  if (
    list &&
    !saving &&
    values.assignee !== NOBODY &&
    values.assignee !== base.assignee &&
    !list.some((m) => m.userId === values.assignee)
  ) {
    setValues({ ...values, assignee: base.assignee });
    setAssigneeGone(true);
    // The refusal that led here says the same.
    setNotice(null);
  }

  const changes: ItemChanges = {
    ...(normalizeLine(values.title) !== base.title ? { title: normalizeLine(values.title) } : null),
    ...(values.assignee !== base.assignee
      ? { assigneeUserId: values.assignee === NOBODY ? null : values.assignee }
      : null),
  };
  const dirty = !done && (values.title !== base.title || values.assignee !== base.assignee);
  useEffect(() => {
    setDirty(dirty && !gone);
  }, [dirty, gone, setDirty]);

  const close = () => void guard.requestClose(() => leaveChecklistDialog(tripId));

  function finish(title: string) {
    setDone(true);
    guard.bypassGuard();
    if (guard.navigation.isFocused()) leaveChecklistDialog(tripId);
    toast.success('Item updated', { description: title });
  }

  /** The item shows what was asked for. */
  const matches = (item: ChecklistItemDto) =>
    (changes.title === undefined || item.title === changes.title) &&
    (changes.assigneeUserId === undefined || item.assigneeUserId === changes.assigneeUserId);

  /** The read after a refusal found a newer item: the merge above says what happened. */
  const rebases = (lists: ChecklistDto[] | undefined) => {
    const now = lists?.find((l) => l.id === listId)?.items.find((i) => i.id === first.id);
    return now !== undefined && now.version > base.version;
  };

  async function save() {
    if (running.current || gone) return;
    const problem = titleProblem(values.title, ITEM_TITLE_MAX);
    if (problem) {
      setError(problem);
      return;
    }
    if (Object.keys(changes).length === 0) {
      close();
      return;
    }
    running.current = true;
    setError(null);
    setNotice(null);
    setChanged(false);
    setAssigneeGone(false);
    setSaving(true);
    setGuardSaving(true);
    const outcome = await writes.updateItem(listId, first.id, {
      ...changes,
      version: base.version,
    });
    running.current = false;
    if (!mounted.current) {
      if (outcome.kind === 'uncertain') toast.warning(SAVE_UNCERTAIN);
      else if (outcome.kind === 'failed' || outcome.kind === 'missing') {
        toast.error(describeChecklistError(outcome.error));
      }
      return;
    }
    setSaving(false);
    setGuardSaving(false);
    const title = changes.title ?? base.title;
    if (outcome.kind === 'done') finish(title);
    else if (outcome.kind === 'uncertain') {
      const now = outcome.latest
        ?.find((l) => l.id === listId)
        ?.items.find((i) => i.id === first.id);
      if (now && matches(now)) finish(title);
      else {
        // Only when theirs is known to be newer: a flag left set would take a later change unasked.
        if (now && now.version > base.version) setFollow(true);
        setNotice(SAVE_UNCERTAIN);
      }
    } else if (outcome.kind === 'unavailable') onLost();
    else if (outcome.kind === 'failed' && rebases(outcome.latest)) setFollow(true);
    else if (outcome.kind === 'failed' || outcome.kind === 'missing') {
      setNotice(describeChecklistError(outcome.error));
    }
  }

  const options = [
    { value: NOBODY, label: 'Nobody' },
    ...(list ?? []).map((m) => ({
      value: m.userId,
      label: m.userId === userId ? `${memberName(m)} (you)` : memberName(m),
    })),
  ];
  // Whoever it is assigned to is always shown as chosen, also before the members are read.
  if (values.assignee !== NOBODY && !options.some((o) => o.value === values.assignee)) {
    options.push({ value: values.assignee, label: 'Assigned member' });
  }

  return (
    <ModalSheet
      title="Edit item"
      onClose={close}
      closeDisabled={saving}
      compactFooter
      compactHeader
      footer={
        <FormActions
          cancel={<Button label="Cancel" variant="secondary" onPress={close} inactive={saving} />}
          primary={
            <Button label="Save" onPress={() => void save()} loading={saving} inactive={gone} />
          }
        />
      }
    >
      <View style={styles.body}>
        {notice ? <Banner tone="error" message={notice} /> : null}
        {gone ? <Banner tone="error" message={deletedWhileEditing('item')} /> : null}
        {changed ? <Banner tone="info" message={CHANGED_MESSAGE} announce /> : null}
        {newer && !follow && !saving && !done && !gone ? (
          <Banner
            tone="warning"
            message="Someone else changed this item."
            compact
            announce
            action={
              <Button label="Show changes" variant="secondary" onPress={() => setFollow(true)} />
            }
          />
        ) : null}
        {assigneeGone ? <Banner tone="info" message={ASSIGNEE_GONE_MESSAGE} announce /> : null}
        <TextField
          label="Item"
          value={values.title}
          onChangeText={(title) => {
            setValues((now) => ({ ...now, title }));
            setError(null);
          }}
          error={error}
          editable={!saving}
          returnKeyType="done"
          onSubmitEditing={() => void save()}
        />
        <View style={styles.group}>
          <Text variant="label">Assigned to</Text>
          <ChipGroup
            label="Assigned to"
            kind="choice"
            options={options}
            value={values.assignee}
            onChange={(assignee) => {
              setValues((now) => ({ ...now, assignee }));
              setAssigneeGone(false);
            }}
            disabled={saving}
          />
          {!list && members.isError ? (
            <>
              <Text variant="caption" color="error">
                Could not load the members.
              </Text>
              <Button
                label="Try again"
                accessibilityLabel="Load the members again"
                variant="secondary"
                onPress={() => void members.refetch()}
              />
            </>
          ) : !list ? (
            <Text variant="caption" color="muted">
              Loading members...
            </Text>
          ) : null}
        </View>
      </View>
    </ModalSheet>
  );
}

function EditItem({
  tripId,
  listId,
  itemId,
  userId,
}: {
  tripId: string;
  listId: string;
  itemId: string;
  userId: string | null;
}) {
  const focused = useIsFocused();
  const [writeLost, setWriteLost] = useState(false);
  const result = useChecklists(tripId, { enabled: focused && !writeLost });
  const lost = writeLost || result.unavailable;
  useForgetWhenLost(tripId, userId, lost);
  const current = result.checklists
    ?.find((l) => l.id === listId)
    ?.items.find((i) => i.id === itemId);
  const [shown, setShown] = useState(current);
  if (!shown && current) setShown(current);

  if (lost) return <DialogMessage title="Edit item" tripId={tripId} lost />;
  if (shown) {
    return (
      <EditItemForm
        tripId={tripId}
        listId={listId}
        userId={userId}
        first={shown}
        latest={current}
        gone={result.verified && !current}
        onLost={() => setWriteLost(true)}
      />
    );
  }
  return (
    <DialogMessage title="Edit item" tripId={tripId} lost={false}>
      {result.verified ? (
        <EmptyState
          title="Item not found"
          description="It may have been deleted by another member."
        />
      ) : result.failed || result.refreshFailed ? (
        <LoadError
          title="Could not load this item"
          description="Check your connection and try again."
          onRetry={result.refetch}
        />
      ) : (
        <EmptyState loading title="Loading item" />
      )}
    </DialogMessage>
  );
}

export function EditItemScreen() {
  useLockTabBar();
  useCoverTabBar();
  const { tripId, listId, itemId } = useDialogParams();
  const userId = useAuth().user?.id ?? null;
  return (
    <EditItem
      key={`${userId}:${tripId}:${listId}:${itemId}`}
      tripId={tripId}
      listId={listId}
      itemId={itemId}
      userId={userId}
    />
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md },
  group: { gap: spacing.sm },
});
