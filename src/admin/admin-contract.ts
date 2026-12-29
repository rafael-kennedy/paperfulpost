// The admin's routes as a sub-app for the staff app to mount with
// app.route('/', ...), after its own checks.
import { createAdminRoutes } from '@/admin/admin-routes';

export function createStaffAdminRoutes() {
  return createAdminRoutes();
}
