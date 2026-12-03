import { check } from 'express-validator';
import handleValidationErrors from '../../rest/validators/commonValidationHandler.js';

export const createRunValidator = [
    check('agentType').isString().notEmpty().withMessage('error_messages.internal_error'),
    handleValidationErrors
];

export const scanValidator = [
    check('agent').isString().notEmpty().withMessage('error_messages.internal_error'),
    check('lineId').optional({ nullable: true }).isString().withMessage('error_messages.internal_error'),
    handleValidationErrors
];

export const lineIdValidator = [
    check('lineId').isString().notEmpty().withMessage('error_messages.internal_error'),
    handleValidationErrors
];

export const knowledgeMessageValidator = [
    check('lineId').isString().notEmpty().withMessage('error_messages.internal_error'),
    check('content').isString().notEmpty().withMessage('error_messages.content_validation'),
    handleValidationErrors
];
