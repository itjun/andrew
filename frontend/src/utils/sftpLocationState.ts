interface SftpLocationState {
  localCwd: string;
  remoteCwd: string;
  localHome: string;
  remoteHome: string;
  localBack: string[];
  localFwd: string[];
  remoteBack: string[];
  remoteFwd: string[];
}

type SftpLocationPatch = Partial<SftpLocationState>;

const locations = new Map<string, SftpLocationState>();

function freshState(): SftpLocationState {
  return {
    localCwd: "",
    remoteCwd: "",
    localHome: "",
    remoteHome: "",
    localBack: [],
    localFwd: [],
    remoteBack: [],
    remoteFwd: [],
  };
}

// 切换工具后保留目录。主机别名指向新连接时，不能沿用旧路径。
export function getSftpLocation(connectionId: string): SftpLocationState {
  const key = connectionId.trim();
  if (!key) return freshState();
  const current = locations.get(key);
  if (current) return cloneState(current);
  const initial = freshState();
  locations.set(key, initial);
  return cloneState(initial);
}

export function saveSftpLocation(connectionId: string, patch: SftpLocationPatch): SftpLocationState {
  const key = connectionId.trim();
  if (!key) return { ...freshState(), ...patch };
  const current = locations.get(key) || freshState();
  const next: SftpLocationState = {
    ...current,
    ...patch,
    localBack: patch.localBack ? [...patch.localBack] : [...current.localBack],
    localFwd: patch.localFwd ? [...patch.localFwd] : [...current.localFwd],
    remoteBack: patch.remoteBack ? [...patch.remoteBack] : [...current.remoteBack],
    remoteFwd: patch.remoteFwd ? [...patch.remoteFwd] : [...current.remoteFwd],
  };
  locations.set(key, next);
  return cloneState(next);
}

export function rememberRemoteDirectory(connectionId: string | undefined, directory: string) {
  if (!connectionId || !directory) return;
  const prev = getSftpLocation(connectionId);
  if (directory === prev.remoteCwd) return;
  saveSftpLocation(connectionId, {
    remoteCwd: directory,
    remoteBack: prev.remoteCwd ? [...prev.remoteBack, prev.remoteCwd] : prev.remoteBack,
    remoteFwd: [],
  });
}

function cloneState(state: SftpLocationState): SftpLocationState {
  return {
    ...state,
    localBack: [...state.localBack],
    localFwd: [...state.localFwd],
    remoteBack: [...state.remoteBack],
    remoteFwd: [...state.remoteFwd],
  };
}
