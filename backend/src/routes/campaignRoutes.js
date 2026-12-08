import { Router } from 'express';
import { createCampaign, listCampaigns, getCampaignById, updateCampaignById, startCampaign, pauseCampaign, stopCampaign, uploadContacts, addCrmLeads, getKill, putKill } from '../controllers/campaignController.js';

const router = Router();
router.get('/kill-switch', getKill);
router.put('/kill-switch', putKill);
router.post('/', createCampaign);
router.post('/:id/leads', addCrmLeads);
router.post('/:id/contacts', uploadContacts);
router.get('/', listCampaigns);
router.get('/:id', getCampaignById);
router.put('/:id', updateCampaignById);
router.post('/:id/start', startCampaign);
router.post('/:id/pause', pauseCampaign);
router.post('/:id/stop', stopCampaign);
export default router;
