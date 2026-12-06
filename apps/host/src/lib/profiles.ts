/** The profiles in this install, as the host describes them (server/profiles.mjs). */
import { api } from './client';

/** Fired when a profile is renamed, added or chosen, so the sidebar name follows Settings. */
export const PROFILE_CHANGED = 'nostroma:profile-changed';

export interface Profile {
    id: string;
    name: string;
    protected: boolean;
    active: boolean;
}

export interface ProfileState {
    /** The profile Nostroma starts as: it changes as soon as another one is chosen for the next start. */
    id: string;
    name: string;
    protected: boolean;
    /** The profile this run opened as, and the one whose folder the host is using until it starts again. */
    running: string;
    /** True while a protected profile has not been opened in this run. */
    locked: boolean;
    profiles: Profile[];
}

/** Who is working, and who else is in this install. */
export const profileState = () => api.get<ProfileState>('/api/profile');

/** Opens the active profile for this run; the host checks the password. */
export const unlockProfile = (password: string) => api.post<ProfileState>('/api/profile/unlock', { password });

/** Adds a profile with its own folder, and an optional password. */
export const addProfile = (name: string, password: string) =>
    api.post<ProfileState & { profile: Profile }>('/api/profiles', { name, password });

/** Chooses who works the next time Nostroma opens; a protected profile needs its password first. */
export const chooseProfile = (id: string, password: string) =>
    api.post<ProfileState & { ok: boolean; next: boolean }>('/api/profile/choose', { id, password });

/** Renames a profile; its folder and its password stay where they are. */
export const renameProfile = (id: string, name: string) =>
    api.post<ProfileState & { ok: boolean; profile: Profile }>('/api/profile/rename', { id, name });

/** Sets, changes or removes a profile's password; an empty one removes it. */
export const changeProfilePassword = (id: string, password: string, current: string) =>
    api.post<ProfileState & { ok: boolean; profile: Profile }>('/api/profile/password', { id, password, current });

/** Deletes a profile and its folder. */
export const deleteProfile = (id: string) =>
    api.post<ProfileState & { ok: boolean }>('/api/profile/delete', { id });
