/**
 * Built-in dashboard projects. Browser: window.DefaultProjects. Node: module.exports.
 */

(function (factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.DefaultProjects = api;
})(function () {
  'use strict';

  return [
    { id: 'p0', name: 'Lease Accounting 6.x', key: 'NFS', color: '#185FA5', category: 'Core Modules', jql: 'project in (NFS) AND issuetype in (Enhancement, Epic) ORDER BY "Scope Commitment At SC", status DESC, Priority DESC' },
    { id: 'p1', name: 'FOS, Sync Bot & User Aux', key: 'FCO', color: '#3B6D11', category: 'Infrastructure', jql: 'project in (FCO) AND issuetype in (Enhancement, Epic) ORDER BY "Scope Commitment At SC", status DESC, Priority DESC' },
    { id: 'p2', name: 'SAP Posting Bot', key: 'INC', color: '#c47a0f', category: 'Infrastructure', jql: 'project in (INC) AND issuetype in (Enhancement, Epic) ORDER BY "Scope Commitment At SC", status DESC, Priority DESC' },
    { id: 'p3', name: 'General Ledger', key: 'GL', color: '#533AB7', category: 'Core Modules', jql: 'project in (GL) AND issuetype in (Enhancement, Epic) ORDER BY "Scope Commitment At SC", status desc, Priority DESC' },
    { id: 'p4', name: 'Fixed Asset Accounting', key: 'FAA', color: '#993556', category: 'Core Modules', jql: 'project in (FAA) AND issuetype in (Enhancement, Epic) ORDER BY "Scope Commitment At SC" asc, status desc, Priority DESC' },
    { id: 'p5', name: 'Procure To Pay', key: 'P2P', color: '#0F6E56', category: 'Core Modules', jql: 'project in (P2P) AND issuetype in (Enhancement) ORDER BY "Scope Commitment At SC", status desc, Priority DESC' },
    { id: 'p6', name: 'Open Bugs (All Projects)', key: 'BUGS', color: '#D32F2F', category: 'Quality', jql: 'project in (NFS, GL, FCO, FAA, INC, P2P) AND issuetype = Bug ORDER BY priority DESC, created DESC', excludeRelease: true },
    { id: 'p7', name: 'Pre-Go Live Bugs', key: 'PEGL', color: '#a51818', category: 'Quality', jql: 'project in (NFS, GL, FCO, FAA, INC, P2P) AND issuetype = "R&D Pre-GoLive Bug" ORDER BY priority DESC, created DESC', excludeRelease: true },
    { id: 'p8', name: 'Post Go Live Bug', key: 'POGL', color: '#6e111f', category: 'Quality', jql: 'project in (NFS, GL, FCO, FAA, INC, P2P) AND issuetype = "R&D Post-GoLive Bug" ORDER BY priority DESC, created DESC', excludeRelease: true },
  ];
});
