"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { Users, UserPlus, Key, Shield, CheckCircle2, XCircle, RefreshCw } from "lucide-react";
import { useToast } from "@/components/toast";
import { KNOWN_PERMISSIONS } from "@/lib/auth/permissions";

interface StaffMember {
  id: string;
  name: string | null;
  email: string | null;
  role: "ADMIN" | "MANAGER" | "CASHIER" | "RIDER";
  isActive: boolean;
  permissions?: string[];
  createdAt: string;
}

const toast = {
  error: (msg: string) => useToast.getState().show(msg),
  success: (msg: string) => useToast.getState().show(msg),
};

export default function StaffManagementPage() {
  const { data: session } = useSession();
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showResetModal, setShowResetModal] = useState<StaffMember | null>(null);
  const [permsFor, setPermsFor] = useState<StaffMember | null>(null);
  const [permState, setPermState] = useState<Record<string, "default" | "grant" | "revoke">>({});

  const openPerms = (member: StaffMember) => {
    const state: Record<string, "default" | "grant" | "revoke"> = {};
    for (const p of KNOWN_PERMISSIONS) {
      state[p] = member.permissions?.includes(`!${p}`) ? "revoke" : member.permissions?.includes(p) ? "grant" : "default";
    }
    setPermState(state);
    setPermsFor(member);
  };

  const savePerms = async () => {
    if (!permsFor) return;
    const permissions = Object.entries(permState).flatMap(([p, v]) => v === "grant" ? [p] : v === "revoke" ? [`!${p}`] : []);
    try {
      setSubmitting(true);
      const res = await fetch(`/api/admin/staff/${permsFor.id}/permissions`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permissions }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success("Permissions updated");
        setPermsFor(null);
        fetchStaff();
      } else {
        toast.error(data.error || "Failed to update permissions");
      }
    } catch {
      toast.error("Network error updating permissions");
    } finally {
      setSubmitting(false);
    }
  };

  // Form states
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"CASHIER" | "MANAGER" | "ADMIN" | "RIDER">("CASHIER");
  const [newPassword, setNewPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const fetchStaff = async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/admin/staff");
      if (res.ok) {
        const data = await res.json();
        setStaff(data.staff || []);
      } else {
        toast.error("Failed to load staff list");
      }
    } catch {
      toast.error("Network error loading staff list");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStaff();
  }, []);

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      toast.error("Email and password are required");
      return;
    }
    if (password.length < 6) {
      toast.error("Password must be at least 6 characters");
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password, role }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Staff member "${data.staff.name || data.staff.email}" provisioned successfully`);
        setName("");
        setEmail("");
        setPassword("");
        setRole("CASHIER");
        setShowAddModal(false);
        fetchStaff();
      } else {
        toast.error(data.error || "Failed to create staff member");
      }
    } catch {
      toast.error("Network error provisioning staff");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (member: StaffMember) => {
    try {
      const res = await fetch(`/api/admin/staff/${member.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !member.isActive }),
      });
      const data = await res.json();
      if (res.ok) {
        toast.success(
          `Staff member ${!member.isActive ? "activated" : "deactivated"} successfully`
        );
        fetchStaff();
      } else {
        toast.error(data.error || "Failed to update staff status");
      }
    } catch {
      toast.error("Network error updating status");
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showResetModal || !newPassword || newPassword.length < 6) {
      toast.error("New password must be at least 6 characters");
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch(`/api/admin/staff/${showResetModal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: newPassword }),
      });
      const data = await res.json();
      if (res.ok) {
        toast.success("Password reset successfully");
        setShowResetModal(null);
        setNewPassword("");
      } else {
        toast.error(data.error || "Failed to reset password");
      }
    } catch {
      toast.error("Network error resetting password");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Users className="text-orange-500" size={28} />
            Staff Management
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Provision cashier and manager accounts for POS terminal checkout and store operations.
          </p>
        </div>

        <button
          onClick={() => setShowAddModal(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-orange-600 transition"
        >
          <UserPlus size={18} /> Add Staff Member
        </button>
      </div>

      {/* Staff Table */}
      <div className="bg-white rounded-xl shadow-xs border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-bold text-slate-800">Active Staff Accounts</h2>
          <button
            onClick={fetchStaff}
            className="text-slate-500 hover:text-slate-800 text-sm flex items-center gap-1"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
        </div>

        {loading ? (
          <div className="p-8 text-center text-slate-400">Loading staff records...</div>
        ) : staff.length === 0 ? (
          <div className="p-8 text-center text-slate-400">
            No provisioned staff found. Create a Cashier or Manager account to begin.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="bg-slate-50 text-2xs font-extrabold uppercase tracking-wider text-slate-400 border-b border-slate-100">
                <tr>
                  <th className="px-6 py-3">Staff Name</th>
                  <th className="px-6 py-3">Staff Email</th>
                  <th className="px-6 py-3">Role</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3">Created</th>
                  <th className="px-6 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staff.map((member) => (
                  <tr key={member.id} className="hover:bg-slate-50/60 transition">
                    <td className="px-6 py-4 font-semibold text-slate-900">
                      {member.name || "Unnamed"}
                    </td>
                    <td className="px-6 py-4">{member.email}</td>
                    <td className="px-6 py-4">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-2xs font-bold ${
                          member.role === "ADMIN"
                            ? "bg-purple-100 text-purple-700"
                            : member.role === "MANAGER"
                            ? "bg-blue-100 text-blue-700"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        <Shield size={12} />
                        {member.role}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      {member.isActive ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 font-medium text-xs">
                          <CheckCircle2 size={14} /> Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-500 font-medium text-xs">
                          <XCircle size={14} /> Inactive
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-xs text-slate-400">
                      {new Date(member.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-6 py-4 text-right space-x-2">
                      {session?.user?.role === "ADMIN" && member.role !== "ADMIN" && (
                        <button
                          onClick={() => openPerms(member)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 px-2 py-1 rounded-md hover:bg-slate-100 transition"
                        >
                          <Shield size={13} /> Permissions
                        </button>
                      )}
                      <button
                        onClick={() => setShowResetModal(member)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 px-2 py-1 rounded-md hover:bg-slate-100 transition"
                      >
                        <Key size={13} /> Reset Pass
                      </button>
                      <button
                        onClick={() => handleToggleActive(member)}
                        className={`text-xs font-semibold px-2 py-1 rounded-md transition ${
                          member.isActive
                            ? "text-red-600 hover:bg-red-50"
                            : "text-emerald-600 hover:bg-emerald-50"
                        }`}
                      >
                        {member.isActive ? "Deactivate" : "Activate"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Staff Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl animate-scale-in">
            <h3 className="text-lg font-bold text-slate-900 mb-1">Add New Staff Member</h3>
            <p className="text-xs text-slate-500 mb-4">
              Create credentials for cashier POS counter terminal or store management.
            </p>

            <form onSubmit={handleAddStaff} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Ramesh Ghosh"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Staff Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="cashier1@quickcart.com"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Initial Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Role
                </label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as any)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-orange-500 focus:outline-none"
                >
                  <option value="CASHIER">CASHIER (POS Counter Terminal)</option>
                  <option value="MANAGER">MANAGER (POS + Catalog/Orders)</option>
                  <option value="RIDER">RIDER (Delivery, mobile app)</option>
                  <option value="ADMIN">ADMIN (Full Permissions)</option>
                </select>
              </div>

              <div className="flex justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-orange-500 px-5 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
                >
                  {submitting ? "Saving..." : "Create Account"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {permsFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900 mb-1">Permissions</h3>
            <p className="text-xs text-slate-500 mb-4">
              {permsFor.email} ({permsFor.role}). &quot;Role default&quot; follows the role; Grant or Revoke overrides it.
            </p>
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {KNOWN_PERMISSIONS.map((p) => (
                <label key={p} className="flex items-center justify-between gap-3 text-sm">
                  <code className="text-xs text-slate-700">{p}</code>
                  <select
                    value={permState[p] ?? "default"}
                    onChange={(e) => setPermState((s) => ({ ...s, [p]: e.target.value as "default" | "grant" | "revoke" }))}
                    className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                  >
                    <option value="default">Role default</option>
                    <option value="grant">Grant</option>
                    <option value="revoke">Revoke</option>
                  </select>
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-3 pt-4">
              <button type="button" onClick={() => setPermsFor(null)} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button type="button" disabled={submitting} onClick={savePerms} className="rounded-lg bg-orange-500 px-5 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50">
                {submitting ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {showResetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl animate-scale-in">
            <h3 className="text-lg font-bold text-slate-900 mb-1">Reset Password</h3>
            <p className="text-xs text-slate-500 mb-4">
              Reset password for <strong>{showResetModal.email}</strong>.
            </p>

            <form onSubmit={handleResetPassword} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowResetModal(null)}
                  className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-orange-500 px-5 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
                >
                  {submitting ? "Saving..." : "Update Password"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
