# CS-03 problem statement (official text, OK BOZ)

This is the authority for every requirement. It was supplied by the team on 10 December 2026 and is
copied here word for word.

---

Enterprise Telecalling ERP & CRM Platform

OK BOZ
Company-Sponsored
Problem Statement Code

CS-03

Company Name

OK BOZ

Tech Domain

Full-Stack Development

Category

Company-Sponsored

Description

Problem Description
Businesses operating across multiple branches often face challenges in managing employees, customer databases, lead assignments, incoming and outgoing calls, call recordings and performance tracking through separate systems.

Traditional telecalling solutions lack centralised control, structured communication workflows, branch-level data management and integrated CRM capabilities.

The challenge is to develop a complete, scalable, cloud-based Enterprise Tele-calling ERP and CRM platform called MY CONNECT, integrating Cloud PBX, customer relationship management and mobile calling functionalities into a single system.

The platform should enable an organization to manage multiple branches, departments, employees, customer interactions and calling operations through one centralized backend and database.

Proposed Solution
Develop a centralised enterprise platform with web-based administrative panels and Android/iOS mobile applications.

The system must support a single central telephony provider account with two central virtual telephone numbers: one for incoming calls and one for outgoing calls. Multiple branches should operate through this shared telephony infrastructure without maintaining separate provider accounts or numbers.

The solution should integrate call management, CRM, lead tracking, employee management, automated call recording, follow-ups, notifications and performance analytics.
Core Modules and Functional Requirements
A. Super Admin Panel
Centralised dashboard for organisation-wide operations.
Create, manage and monitor multiple branches.
Manage employees and user permissions.
Configure central telephony provider accounts and virtual numbers.
Manage extensions and global CRM records.
Access authorised call recordings and consolidated reports.

B. Branch Admin Panel
Manage branch-specific employees and teams.
Create employees and automatically generate unique extensions.
Import leads through Excel/CSV.
Assign, distribute and reassign leads.
Monitor branch calls, recordings and employee performance.
Manage branch-level reports and follow-ups.

C. Team Leader Panel
Manage team members and assigned leads.
Monitor employee calling activities.
Track follow-ups and team performance.
Monitor lead conversion and pending activities.

D. Employee Web and Mobile Applications
 Individual employee login and dashboard.
Manual calling and assigned-lead calling.
Incoming call notifications.
Customer and lead management.
Automatic call disposition after call disconnection.
Follow-up creation and status updates.
E. Cloud Telephony Integration
Integrate Exotel and/or Plivo.
Centralized incoming and outgoing call management.
 Employee extension-based calling.
Automatic call recording.
Incoming call routing and call transfers.
Real-time call status tracking.

F. CRM Module
Centralised customer database.
Lead creation and assignment.
Excel/CSV lead imports.
Customer interaction history.
Follow-up scheduling.
Lead status and conversion tracking.

G. Reports and Analytics
Branch-wise and employee-wise performance.
Incoming and outgoing call reports.
Answered, missed and failed calls.
Call duration and conversion reports.
Follow-up and productivity reports.
Export reports in Excel, CSV and PDF.

Technical Requirements
The proposed platform will be developed using Laravel as the backend framework and React.js / Next.js for the web frontend. Mobile applications for Android and iOS will be developed using Flutter. MySQL 8 will be used as the primary database, while Redis will handle caching to improve system performance.

For real-time communication, the platform will use Laravel Reverb / WebSockets. Cloud telephony integration will be implemented using Exotel or Plivo. Push notifications will be managed through Firebase Cloud Messaging (FCM). Files and documents will be stored using private S3-compatible storage, ensuring secure access and management. The platform will be hosted on AWS or an equivalent cloud infrastructure provider to ensure scalability, reliability, and performance.

Important Business Rules
The system must follow these essential requirements:
1. Only the Super Admin can manage the central telephony provider account.
2. The organisation must maintain only two central virtual numbers.
3. Branches must not have separate telephony accounts or numbers.
4. Every employee must have an individual login and unique extension.
5. All eligible calls must be recorded automatically.
6. Employees must not have access to call recordings.
7. Recording access must be restricted to authorised administrators.
8. Call disposition must open automatically after call disconnection.
9. Call details and follow-ups must be saved in the CRM.
10. Branch-level data must remain isolated and secure.

Expected Hackathon Deliverable
Participants are expected to develop a functional prototype demonstrating the core features of the MY CONNECT platform.

Final Submission Expectations
Teams should demonstrate the working application, explain the system architecture, showcase the main workflows and provide a brief explanation of the technologies used, security implementation and future scalability.

The prototype should include:
 Role-based web application with separate dashboards.
Multi-branch and employee management.
Lead assignment and CRM functionality.
Centralized calling architecture.
Employee calling interface.
Call history and disposition management.
Follow-up tracking and reporting.
Secure role-based access and branch-level data isolation.

Suggested Tech Stack

MERN Stack
Python
