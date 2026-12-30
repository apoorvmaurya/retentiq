import { initBotId } from 'botid/client/core';
import { PROTECTED_BOTID_ROUTES } from '@/lib/botidRoutes';

initBotId({
  protect: [...PROTECTED_BOTID_ROUTES],
});
