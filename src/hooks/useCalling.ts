import { useEffect, useState } from 'react';
import { useOrganization } from '@/context/OrganizationContext';
import { NO_CALLING, VOICE_SETUP_CHANGED, voiceSetup } from '@/services/voice/client';
import type { VoiceSetup } from '../../api/_voice/shared/types';

/**
 * Whether this person can ring a lead from the CRM itself. The owner and
 * admins can, and so can a person who was given Calls on the Team page, once
 * a phone provider has been set up. For everyone else the Call button keeps
 * handing the number to the device's own phone app.
 *
 * `seesAll`: every call of the workspace (the owner, admins, and a person
 * given all calls). Otherwise only the person's own calls and recordings: the
 * server decides that, this only chooses the words on screen.
 */
export function useCalling(): { setup: VoiceSetup; inApp: boolean; mayListen: boolean; mayCall: boolean; seesAll: boolean } {
  const { areaLevel, organization } = useOrganization();
  const given = areaLevel('calls');
  const mayCall = given !== 'none';
  // The person's own team: the countries it can call from are its own numbers.
  const organizationId = organization?.organizationId ?? null;
  const [setup, setSetup] = useState<VoiceSetup>(NO_CALLING);

  useEffect(() => {
    if (!mayCall) {
      setSetup(NO_CALLING);
      return;
    }
    let live = true;
    const ask = () => { void voiceSetup(organizationId).then((s) => { if (live) setSetup(s); }); };
    ask();
    // A number bought or given back changes the countries the team can call.
    window.addEventListener(VOICE_SETUP_CHANGED, ask);
    return () => {
      live = false;
      window.removeEventListener(VOICE_SETUP_CHANGED, ask);
    };
  }, [mayCall, organizationId]);

  return { setup, inApp: mayCall && setup.configured, mayListen: mayCall, mayCall, seesAll: given === 'manage' };
}
