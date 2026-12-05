import { Router } from 'express';
import {
  createCertificateEvent,
  deleteCertificateEvent,
  listCertificateEvents,
  listEventCertificates,
  previewEventCertificate,
  resendEventCertificate,
  updateCertificateEvent,
} from '../controllers/certificateEventController.js';
import authenticate from '../middleware/authenticate.js';
import authorize from '../middleware/authorize.js';
import { validateBody } from '../middleware/validateRequest.js';
import { certificateEventCreateBody, certificateEventUpdateBody, noBody } from '../validators/certificateEventSchemas.js';

// Admin: campus sign-up events and their certificates. Mounted at /api/admin/certificate-events.
const router = Router();
router.use(authenticate, authorize(['admin']));

router.get('/', listCertificateEvents);
router.post('/', validateBody(certificateEventCreateBody), createCertificateEvent);
router.put('/:id', validateBody(certificateEventUpdateBody), updateCertificateEvent);
router.delete('/:id', deleteCertificateEvent);
router.get('/:id/certificates', listEventCertificates);
router.post('/:id/certificates/:certId/resend', validateBody(noBody), resendEventCertificate);
router.get('/:id/preview', previewEventCertificate);

export default router;
