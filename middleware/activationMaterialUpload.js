const multer = require('multer');

const MAX_ACTIVATION_MATERIAL_BYTES = 50 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/markdown',
  'text/plain'
]);

const uploadActivationMaterial = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: MAX_ACTIVATION_MATERIAL_BYTES },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      const error = new Error('Formato de arquivo não suportado.');
      error.statusCode = 415;
      return callback(error);
    }
    return callback(null, true);
  }
});

function receiveActivationMaterial(req, res, next) {
  uploadActivationMaterial.single('file')(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ success: false, message: 'O arquivo excede o limite de 50 MB.' });
    }
    return res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Não foi possível receber o material.'
    });
  });
}

module.exports = {
  ALLOWED_MIME_TYPES,
  MAX_ACTIVATION_MATERIAL_BYTES,
  receiveActivationMaterial,
  uploadActivationMaterial
};
