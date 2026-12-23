import { NextFunction, Request, Response, Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { applyToJob, getOpenJob, listOpenJobs, rejectNul } from '../controllers/careerController.js';

// Public careers page: open jobs and applying to them. Mounted at /api/careers.
const router = Router();

const applyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  message: { success: false, message: 'Too many applications from this network. Please try again in an hour.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const RESUME_MAX_MB = 5;
const upload = multer({
  storage: multer.memoryStorage(),
  // 1 MB per text field: `answers` can carry 40 long answers in a multi-byte script.
  limits: { fileSize: RESUME_MAX_MB * 1024 * 1024, files: 1, fields: 10, parts: 11, fieldNameSize: 100, fieldSize: 1024 * 1024 },
});

const parseApplication = (req: Request, res: Response, next: NextFunction) =>
  upload.single('resume')(req, res, (error: unknown) => {
    // The global 30 s timeout has already answered: saving now would make the retry a duplicate.
    if (res.headersSent) return;
    if (!error) return next();
    const tooLarge = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE';
    const message = tooLarge
      ? `Your CV is too large. The maximum size is ${RESUME_MAX_MB} MB.`
      : 'Your application could not be read. Attach one CV file and try again.';
    res.status(tooLarge ? 413 : 400).json({ success: false, message, errors: [{ field: 'resume', message }] });
  });

router.param('slug', rejectNul);
router.get('/', listOpenJobs);
router.get('/:slug', getOpenJob);
router.post('/:slug/apply', applyLimiter, parseApplication, applyToJob);

export default router;
