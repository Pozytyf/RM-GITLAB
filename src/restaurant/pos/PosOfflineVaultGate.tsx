import { useEffect, useState } from 'react';
import type { PosOfflineKeyEnvelopes } from './posOfflineCrypto';
import { createPosOfflineVault, lockPosOfflineVault, recoverPosOfflineVault, unlockPosOfflineVault } from './posOfflineCrypto';
import { getPosOfflineKeyEnvelopes, migrateLegacyPosOfflineData, savePosOfflineKeyEnvelopes } from './posOfflineVaultStorage';
import { restorePosOfflineVaultRemotely } from './posOfflineVaultBackup';

type Mode = 'loading' | 'enroll' | 'unlock' | 'recover' | 'restore' | 'recovery-code';

export function PosOfflineVaultGate({
  scope,
  restaurantId,
  onUnlocked,
}: {
  scope: string;
  restaurantId: string;
  onUnlocked: () => void;
}) {
  const [mode, setMode] = useState<Mode>('loading');
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [newPassphraseConfirmation, setNewPassphraseConfirmation] = useState('');
  const [recoveryToSave, setRecoveryToSave] = useState('');
  const [pendingEnvelopes, setPendingEnvelopes] = useState<PosOfflineKeyEnvelopes | null>(null);
  const [confirmedSaved, setConfirmedSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    lockPosOfflineVault();
    getPosOfflineKeyEnvelopes(scope)
      .then(envelopes => { if (alive) setMode(envelopes ? 'unlock' : 'enroll'); })
      .catch(err => { if (alive) { setError(err instanceof Error ? err.message : 'Coffre POS indisponible.'); setMode('enroll'); } });
    return () => { alive = false; };
  }, [scope]);

  const finishUnlock = async () => {
    await migrateLegacyPosOfflineData(scope, restaurantId);
    onUnlocked();
  };

  const enroll = async () => {
    if (passphrase.length < 12) throw new Error('Choisissez une phrase secrète d’au moins 12 caractères.');
    if (passphrase !== confirmation) throw new Error('Les deux phrases secrètes ne correspondent pas.');
    const setup = await createPosOfflineVault(scope, passphrase);
    setPendingEnvelopes(setup.envelopes);
    setRecoveryToSave(setup.recoveryCode);
    setConfirmedSaved(false);
    setMode('recovery-code');
  };

  const unlock = async () => {
    const envelopes = await getPosOfflineKeyEnvelopes(scope);
    if (!envelopes) throw new Error('Aucun coffre enregistré pour ce profil.');
    await unlockPosOfflineVault(scope, passphrase, envelopes);
    await finishUnlock();
  };

  const restoreRemote = async () => {
    if (newPassphrase.length < 12) throw new Error('Choisissez une nouvelle phrase secrète d’au moins 12 caractères.');
    if (newPassphrase !== newPassphraseConfirmation) throw new Error('Les deux nouvelles phrases secrètes ne correspondent pas.');
    await restorePosOfflineVaultRemotely(scope, restaurantId, recoveryCode, newPassphrase);
    await finishUnlock();
  };

  const recover = async () => {
    const envelopes = await getPosOfflineKeyEnvelopes(scope);
    if (!envelopes) throw new Error('Aucun coffre enregistré pour ce profil.');
    if (newPassphrase.length < 12) throw new Error('Choisissez une nouvelle phrase secrète d’au moins 12 caractères.');
    if (newPassphrase !== newPassphraseConfirmation) throw new Error('Les deux nouvelles phrases secrètes ne correspondent pas.');
    const rotated = await recoverPosOfflineVault(scope, recoveryCode, envelopes, newPassphrase);
    await savePosOfflineKeyEnvelopes(scope, rotated);
    await finishUnlock();
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await action(); }
    catch (err) { lockPosOfflineVault(); setError(err instanceof Error ? err.message : 'Opération impossible.'); }
    finally { setBusy(false); }
  };

  const completeEnrollment = () => {
    if (!confirmedSaved) return;
    void run(async () => {
      if (!pendingEnvelopes) throw new Error('Coffre en attente introuvable. Recommencez la création.');
      await savePosOfflineKeyEnvelopes(scope, pendingEnvelopes);
      await finishUnlock();
    });
  };

  if (mode === 'loading') return <div className="min-h-[55vh] grid place-items-center text-sm text-[var(--rm-ink-muted)]">Chargement du coffre POS sécurisé…</div>;

  return (
    <div className="min-h-[65vh] flex items-center justify-center p-4">
      <section className="w-full max-w-lg rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-6 space-y-4 text-[var(--rm-ink)] shadow-sm" data-testid="pos-offline-vault-gate">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-[#14B8A6]/15 text-[#14B8A6] grid place-items-center text-xl">🔐</div>
          <div>
            <h2 className="font-bold text-lg">Coffre hors ligne du POS</h2>
            <p className="text-xs text-[var(--rm-ink-muted)]">Les commandes et le cache seront chiffrés sur cet appareil.</p>
          </div>
        </div>

        {mode === 'enroll' && <>
          <p className="text-sm">Créez une phrase secrète qui sera demandée à l’ouverture du POS sur cet appareil.</p>
          <button type="button" onClick={() => { setMode('restore'); setError(''); }} className="w-full text-sm text-[#0D9488] underline">Restaurer une sauvegarde depuis un autre appareil</button>
          <p className="rounded-lg bg-amber-500/10 p-3 text-xs text-amber-700">Les données historiques n’ayant pas de champ opérateur, la première migration associe la file hors ligne existante au profil utilisateur qui termine le premier déverrouillage. Vérifiez l’opérateur choisi avant cette première migration.</p>
          <label className="block text-xs font-semibold">Phrase secrète (12 caractères minimum)</label>
          <input data-testid="pos-vault-passphrase" type="password" autoComplete="new-password" value={passphrase} onChange={e => setPassphrase(e.target.value)} className="w-full rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 text-sm" />
          <label className="block text-xs font-semibold">Confirmer la phrase secrète</label>
          <input type="password" autoComplete="new-password" value={confirmation} onChange={e => setConfirmation(e.target.value)} className="w-full rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 text-sm" />
          <button type="button" disabled={busy} onClick={() => void run(enroll)} className="w-full rounded-lg bg-[#FF8738] p-3 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Création…' : 'Créer le coffre sécurisé'}</button>
        </>}

        {mode === 'unlock' && <>
          <p className="text-sm">Déverrouillez le coffre pour consulter les données hors ligne et synchroniser la file de commandes.</p>
          <label className="block text-xs font-semibold">Phrase secrète</label>
          <input data-testid="pos-vault-passphrase" type="password" autoComplete="current-password" value={passphrase} onChange={e => setPassphrase(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void run(unlock); }} className="w-full rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 text-sm" />
          <button type="button" disabled={busy || !passphrase} onClick={() => void run(unlock)} className="w-full rounded-lg bg-[#FF8738] p-3 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Déverrouillage…' : 'Déverrouiller le POS'}</button>
          <button type="button" onClick={() => { setMode('recover'); setError(''); }} className="w-full text-sm text-[#0D9488] underline">Récupérer la clé locale avec mon code de secours</button>
          <button type="button" onClick={() => { setMode('restore'); setError(''); }} className="w-full text-sm text-[#0D9488] underline">Restaurer une sauvegarde depuis un autre appareil</button>
        </>}

        {mode === 'recover' && <>
          <p className="text-sm">Le code de secours permet de retrouver la clé et de définir une nouvelle phrase secrète.</p>
          <label className="block text-xs font-semibold">Code de secours</label>
          <input value={recoveryCode} onChange={e => setRecoveryCode(e.target.value)} autoComplete="off" className="w-full rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 font-mono text-sm" />
          <label className="block text-xs font-semibold">Nouvelle phrase secrète (12 caractères minimum)</label>
          <input type="password" autoComplete="new-password" value={newPassphrase} onChange={e => setNewPassphrase(e.target.value)} className="w-full rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 text-sm" />
          <label className="block text-xs font-semibold">Confirmer la nouvelle phrase secrète</label>
          <input type="password" autoComplete="new-password" value={newPassphraseConfirmation} onChange={e => setNewPassphraseConfirmation(e.target.value)} className="w-full rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 text-sm" />
          <button type="button" disabled={busy || !recoveryCode || newPassphrase.length < 12 || newPassphrase !== newPassphraseConfirmation} onClick={() => void run(recover)} className="w-full rounded-lg bg-[#FF8738] p-3 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Récupération…' : 'Récupérer et déverrouiller'}</button>
          <button type="button" onClick={() => setMode('unlock')} className="w-full text-sm underline">Retour</button>
        </>}

        {mode === 'restore' && <>
          <p className="text-sm">Connectez-vous avec le même compte utilisateur que sur l’ancien appareil. La sauvegarde téléchargée reste chiffrée ; votre code de secours permet de retrouver la clé et de définir une nouvelle phrase secrète sur cet appareil. La restauration ne remplace jamais un cache POS local. Utilisez un profil navigateur neuf sur le nouvel appareil ; conservez et synchronisez tout cache existant.</p>
          <label className="block text-xs font-semibold">Code de secours enregistré sur l’ancien appareil</label>
          <input value={recoveryCode} onChange={e => setRecoveryCode(e.target.value)} autoComplete="off" className="w-full rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 font-mono text-sm" />
          <label className="block text-xs font-semibold">Nouvelle phrase secrète (12 caractères minimum)</label>
          <input type="password" autoComplete="new-password" value={newPassphrase} onChange={e => setNewPassphrase(e.target.value)} className="w-full rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 text-sm" />
          <label className="block text-xs font-semibold">Confirmer la nouvelle phrase secrète</label>
          <input type="password" autoComplete="new-password" value={newPassphraseConfirmation} onChange={e => setNewPassphraseConfirmation(e.target.value)} className="w-full rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 text-sm" />
          <button type="button" disabled={busy || !recoveryCode || newPassphrase.length < 12 || newPassphrase !== newPassphraseConfirmation} onClick={() => void run(restoreRemote)} className="w-full rounded-lg bg-[#FF8738] p-3 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Téléchargement et restauration…' : 'Restaurer le coffre chiffré'}</button>
          <button type="button" onClick={() => setMode('enroll')} className="w-full text-sm underline">Retour</button>
        </>}

        {mode === 'recovery-code' && <>
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Conservez ce code dans un endroit sûr, séparé de l’appareil. Il ne sera plus affiché après cette étape. Toute personne qui le possède peut récupérer la clé de ce coffre.</div>
          <div className="rounded-lg bg-[var(--rm-surface-muted)] p-4 text-center font-mono text-base font-bold tracking-wider break-all select-all" data-testid="pos-vault-recovery-code">{recoveryToSave}</div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmedSaved} onChange={e => setConfirmedSaved(e.target.checked)} className="mt-1" /><span>J’ai copié et conservé ce code de secours en lieu sûr.</span></label>
          <button type="button" disabled={!confirmedSaved || busy} onClick={completeEnrollment} className="w-full rounded-lg bg-[#FF8738] p-3 text-sm font-bold text-white disabled:opacity-50">J’ai conservé mon code — ouvrir le POS</button>
        </>}

        {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">{error}</p>}
        <p className="text-[11px] text-[var(--rm-ink-muted)]">La phrase secrète et le code de secours ne sont jamais envoyés au serveur. En cas de perte des deux, les données chiffrées ne pourront pas être récupérées.</p>
      </section>
    </div>
  );
}
