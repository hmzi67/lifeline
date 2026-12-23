import { Router } from 'express';
import {
  createJob,
  deleteApplication,
  deleteJob,
  downloadResume,
  exportApplications,
  getJob,
  listApplications,
  listJobs,
  rejectNul,
  updateApplication,
  updateJob,
} from '../controllers/careerController.js';
import authenticate from '../middleware/authenticate.js';
import authorize from '../middleware/authorize.js';
import { validateBody } from '../middleware/validateRequest.js';
import { applicationUpdateBody, jobCreateBody, jobUpdateBody } from '../validators/careerSchemas.js';

// Admin: job postings and the applications sent to them. Mounted at /api/admin/careers.
const router = Router();
router.use(authenticate, authorize(['admin']));
router.param('id', rejectNul);

router.get('/jobs', listJobs);
router.post('/jobs', validateBody(jobCreateBody), createJob);
router.get('/jobs/:id', getJob);
router.put('/jobs/:id', validateBody(jobUpdateBody), updateJob);
router.delete('/jobs/:id', deleteJob);
router.get('/jobs/:id/applications', listApplications);
router.get('/applications', listApplications);
router.get('/applications/export', exportApplications);
router.put('/applications/:id', validateBody(applicationUpdateBody), updateApplication);
router.delete('/applications/:id', deleteApplication);
router.get('/applications/:id/resume', downloadResume);

export default router;
