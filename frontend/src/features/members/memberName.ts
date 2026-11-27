import type { MemberDto } from '@/api/collaboration';

export const memberName = (member: MemberDto) => member.displayName.trim() || 'Unnamed member';
