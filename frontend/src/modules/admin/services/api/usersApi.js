import axiosInstance from '@core/api/axios';

/**
 * Admin user, seller, and reports endpoints.
 * Per-domain split (P4.5).
 */
export const adminUsersApi = {
    getStats: (params) => axiosInstance.get('/admin/stats', { params }),
    getReports: () => axiosInstance.get('/admin/reports'),

    getUsers: (params) => axiosInstance.get('/admin/users', { params }),
    getUserById: (id) => axiosInstance.get(`/admin/users/${id}`),
    deleteUser: (id) => axiosInstance.delete(`/admin/users/${id}`),

    getSellers: (params) => axiosInstance.get('/admin/sellers', { params }),
    getActiveSellers: (params) =>
        axiosInstance.get('/admin/sellers/active', { params }),
    getSellerLocations: (params) =>
        axiosInstance.get('/admin/sellers/locations', { params }),
    getPendingSellers: (params) =>
        axiosInstance.get('/admin/sellers/pending', { params }),
    approveSeller: (id) => axiosInstance.patch(`/admin/sellers/approve/${id}`),
    updateSellerStatus: (id, isActive) =>
        axiosInstance.patch(`/admin/sellers/${id}/status`, { isActive }),
    deleteSeller: (id) => axiosInstance.delete(`/admin/sellers/${id}`),
    rejectSeller: (id, data) =>
        axiosInstance.delete(`/admin/sellers/reject/${id}`, { data }),

    getPasswordResetRequests: (params) =>
        axiosInstance.get('/admin/sellers/password-resets', { params }),
    approvePasswordReset: (id) =>
        axiosInstance.patch(`/admin/sellers/password-resets/${id}/approve`),
    rejectPasswordReset: (id, data) =>
        axiosInstance.patch(`/admin/sellers/password-resets/${id}/reject`, data),
};

export default adminUsersApi;
