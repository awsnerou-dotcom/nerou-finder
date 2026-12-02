import React, { useState, useEffect } from "react";
import { Sparkles, Building2, Calendar, MapPin, Download, ArrowRight, CheckCircle2, ChevronRight, X, DollarSign, UserCheck } from "lucide-react";
import { Project, Organization, User } from "../types.js";
import { touchPayload } from "../lib/attribution.js";

interface ProjectsViewProps {
  isRtl: boolean;
  organizations: Organization[];
  users: User[];
}

export default function ProjectsView({ isRtl, organizations, users }: ProjectsViewProps) {
  const [selectedProject, setSelectedProject] = useState<any | null>(null);
  const [inquiryName, setInquiryName] = useState("");
  const [inquiryPhone, setInquiryPhone] = useState("");
  const [inquiryEmail, setInquiryEmail] = useState("");
  const [success, setSuccess] = useState(false);
  const [liveProjects, setLiveProjects] = useState<Project[]>([]);

  useEffect(() => {
    fetch("/api/projects")
      .then(res => res.json())
      .then((data: Project[]) => setLiveProjects(data))
      .catch(e => console.error("Error fetching projects:", e));
  }, []);

  const developerProjects = liveProjects.map(proj => {
    // A platform-developer project's display name still resolves live against the
    // Organization record (in case the org later renames itself); an off-platform project's
    // developerName is plain free text the submitting agent/agency typed in, so it's used as-is.
    const org = proj.isPlatformDeveloper ? organizations.find(o => o.id === proj.developerId) : undefined;
    const developerName = org?.name || proj.developerName || "Verified Developer";
    const developerNameAr = org?.nameAr || proj.developerNameAr || developerName;

    // "Represented by" attribution - only relevant when this project has no platform developer
    // account of its own, i.e. an agent/agency entered it on behalf of a real-world developer.
    // Resolves the representing agent/agency's display name the same way agent/org names are
    // already resolved elsewhere in this app (agent full name, or their org's name).
    let representedBy: string | undefined;
    let representedByAr: string | undefined;
    if (!proj.isPlatformDeveloper) {
      const creatorOrg = proj.createdByOrgId ? organizations.find(o => o.id === proj.createdByOrgId) : undefined;
      const creatorUser = users.find(u => u.id === proj.createdByUserId);
      representedBy = creatorOrg?.name || creatorUser?.fullName;
      representedByAr = creatorOrg?.nameAr || creatorOrg?.name || creatorUser?.fullName;
    }

    return {
      id: proj.id,
      name: proj.name,
      nameAr: proj.nameAr || proj.name,
      developer: developerName,
      developerAr: developerNameAr,
      isPlatformDeveloper: proj.isPlatformDeveloper,
      representedBy,
      representedByAr,
      location: `${proj.district}, ${proj.city}`,
      locationAr: `${proj.district}، ${proj.city}`,
      price: "Contact for Pricing",
      priceAr: "تواصل معنا للأسعار",
      delivery: proj.deliveryDate || "TBD",
      deliveryAr: proj.deliveryDate || "قيد التحديد",
      status: proj.status,
      image: proj.images?.[0] || "https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80",
      description: proj.description,
      descriptionAr: proj.description,
      amenities: []
    };
  });

  // Previously this concatenated three fabricated placeholder projects (using the real names
  // of actual Qatari developers - UDC, Qatari Diar, Barwa - none of which are registered on
  // this platform) with genuine API results, rendered indistinguishably from real listings.
  // Their "Download Brochure" inquiry form also silently submitted leads against a projectId
  // that doesn't exist in the database. Only real developer-submitted projects are shown now.
  const projects = developerProjects;

  const handleInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inquiryName || !inquiryPhone) return;
    
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: selectedProject.id,
          visitorName: inquiryName,
          visitorPhone: inquiryPhone,
          visitorEmail: inquiryEmail,
          message: `Inquiry about developer project: ${selectedProject.name}`,
          contactMethod: "EMAIL",
          source: "Developer Portal",
          touch: touchPayload()
        })
      });
      if (res.ok) {
        setSuccess(true);
        setTimeout(() => {
          setSuccess(false);
          setInquiryName("");
          setInquiryPhone("");
          setInquiryEmail("");
          setSelectedProject(null);
        }, 2500);
      }
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200" dir={isRtl ? "rtl" : "ltr"}>
      <div>
        <h2 className="text-2xl font-serif text-ink font-medium flex items-center gap-2">
          <Building2 className="text-gold" size={24} />
          <span>{isRtl ? "مشاريع المطورين والمخططات الرئيسية" : "Developer Master Planned Projects"}</span>
        </h2>
        <p className="text-xs text-ink-muted mt-1">
          {isRtl
            ? "استكشف أحدث مشاريع البيع على الخارطة والمجتمعات الفاخرة المخططة من كبار المطورين في قطر."
            : "Explore the latest premium off-plan developments and signature communities in Doha & Lusail."}
        </p>
      </div>

      {projects.length === 0 ? (
        <div className="text-center py-16 bg-surface rounded-xl border border-border">
          <Building2 size={32} className="mx-auto text-border mb-3" />
          <p className="text-sm font-semibold text-ink">
            {isRtl ? "لا توجد مشاريع منشورة حالياً" : "No published projects yet"}
          </p>
          <p className="text-xs text-ink-muted mt-1">
            {isRtl
              ? "يقوم المطورون الموثّقون حالياً بإعداد مخططاتهم الرئيسية. تحقق مرة أخرى قريباً."
              : "Verified developers are still setting up their master plans. Check back soon."}
          </p>
        </div>
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {projects.map((proj) => (
          <div key={proj.id} className="bg-surface border border-border rounded-xl overflow-hidden hover:shadow-md transition-all flex flex-col justify-between">
            <div>
              <div className="relative h-48 bg-surface-2">
                <img src={proj.image} alt={proj.name} className="w-full h-full object-cover" />
                <span className="absolute top-3 right-3 bg-chrome text-gold text-[9px] font-bold px-2 py-0.5 rounded-full uppercase">
                  {proj.status.replace("_", " ")}
                </span>
              </div>
              <div className="p-4 space-y-2">
                <span className="text-[10px] text-gold font-bold block uppercase tracking-wider">{isRtl ? proj.developerAr : proj.developer}</span>
                <h3 className="font-serif font-bold text-ink text-base">{isRtl ? proj.nameAr : proj.name}</h3>
                <div className="flex items-center gap-1.5 text-xs text-ink-muted">
                  <MapPin size={13} />
                  <span>{isRtl ? proj.locationAr : proj.location}</span>
                </div>
                <p className="text-xs text-ink-muted line-clamp-3 mt-1 leading-relaxed">
                  {isRtl ? proj.descriptionAr : proj.description}
                </p>
                {/* Off-platform developer: this project has no real developer account of its
                    own, so full responsibility for it sits with the agent/agency who entered
                    it - shown transparently rather than implying a verified developer account. */}
                {!proj.isPlatformDeveloper && (proj.representedBy || proj.representedByAr) && (
                  <div className="flex items-center gap-1.5 text-[10px] text-ink-muted pt-1">
                    <UserCheck size={12} className="text-gold shrink-0" />
                    <span>
                      {isRtl ? "بواسطة: " : "Represented by: "}
                      <strong className="text-ink">{isRtl ? (proj.representedByAr || proj.representedBy) : (proj.representedBy || proj.representedByAr)}</strong>
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-surface-2 flex items-center justify-between">
              <div className="leading-tight">
                <span className="text-[9px] text-ink-muted uppercase block">{isRtl ? "سعر البداية" : "STARTING FROM"}</span>
                <span className="text-xs font-bold text-ink">{isRtl ? proj.priceAr : proj.price}</span>
              </div>
              <button
                onClick={() => setSelectedProject(proj)}
                className="px-3 py-1.5 bg-chrome text-white hover:bg-chrome-hover text-xs font-bold rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
              >
                <span>{isRtl ? "تفاصيل واستفسار" : "Details & Inquire"}</span>
                <ChevronRight size={14} className={isRtl ? "rotate-180" : ""} />
              </button>
            </div>
          </div>
        ))}
      </div>
      )}

      {/* DETAIL MODAL */}
      {selectedProject && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface rounded-xl border border-border shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-6">
            <div className="flex justify-between items-start border-b border-surface-2 pb-3">
              <div>
                <span className="text-[10px] text-gold font-bold block uppercase tracking-wider">
                  {isRtl ? selectedProject.developerAr : selectedProject.developer}
                </span>
                <h3 className="font-serif text-lg font-bold text-ink">
                  {isRtl ? selectedProject.nameAr : selectedProject.name}
                </h3>
                {!selectedProject.isPlatformDeveloper && (selectedProject.representedBy || selectedProject.representedByAr) && (
                  <div className="flex items-center gap-1.5 text-[10px] text-ink-muted pt-1">
                    <UserCheck size={12} className="text-gold shrink-0" />
                    <span>
                      {isRtl ? "بواسطة: " : "Represented by: "}
                      <strong className="text-ink">{isRtl ? (selectedProject.representedByAr || selectedProject.representedBy) : (selectedProject.representedBy || selectedProject.representedByAr)}</strong>
                    </span>
                  </div>
                )}
              </div>
              <button
                onClick={() => setSelectedProject(null)}
                className="p-1.5 bg-surface-2 border border-border rounded-lg hover:bg-border cursor-pointer"
                aria-label={isRtl ? "إغلاق" : "Close"}
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs text-ink">
              <div className="space-y-4">
                <img src={selectedProject.image} alt={selectedProject.name} className="w-full h-40 object-cover rounded-lg border border-border" />
                <p className="leading-relaxed text-ink-muted">
                  {isRtl ? selectedProject.descriptionAr : selectedProject.description}
                </p>

                <div className="bg-canvas p-3 rounded-lg border border-surface-2 space-y-2">
                  <span className="font-bold text-[10px] text-gold uppercase block">{isRtl ? "المواصفات الرئيسية" : "Key Specifications"}</span>
                  <p className="flex items-center gap-1.5"><MapPin size={12} className="text-gold shrink-0" /> {isRtl ? "الموقع: " : "Location: "} <strong>{isRtl ? selectedProject.locationAr : selectedProject.location}</strong></p>
                  <p className="flex items-center gap-1.5"><Calendar size={12} className="text-gold shrink-0" /> {isRtl ? "التسليم المتوقع: " : "Expected Delivery: "} <strong>{isRtl ? selectedProject.deliveryAr : selectedProject.delivery}</strong></p>
                  <p className="flex items-center gap-1.5"><DollarSign size={12} className="text-gold shrink-0" /> {isRtl ? "تبدأ من: " : "Price: "} <strong>{isRtl ? selectedProject.priceAr : selectedProject.price}</strong></p>
                </div>
              </div>

              {/* Inquiry block */}
              <div className="bg-ink-inverse border border-border p-4 rounded-xl space-y-3">
                <h4 className="font-serif font-bold text-sm text-ink border-b border-surface-2 pb-1">
                  {isRtl ? "احجز وحدتك أو حمل الكتيب" : "Request Brochure & Pricing"}
                </h4>
                {success ? (
                  <div className="p-4 bg-emerald-50 text-emerald-800 rounded-lg border border-emerald-200 text-center space-y-2">
                    <CheckCircle2 className="mx-auto text-emerald-600" size={32} />
                    <p className="font-bold text-xs">{isRtl ? "تم إرسال طلبك بنجاح!" : "Brochure Inquiry Submitted!"}</p>
                    <p className="text-[10px]">{isRtl ? "سيتواصل معك فريق مبيعات المطور مباشرة." : "The developer relations desk will contact you shortly."}</p>
                  </div>
                ) : (
                  <form onSubmit={handleInquiry} className="space-y-3">
                    <div>
                      <label className="block text-[10px] font-semibold text-ink-muted mb-1">{isRtl ? "الاسم الكامل" : "Full Name"}</label>
                      <input
                        type="text"
                        required
                        value={inquiryName}
                        onChange={(e) => setInquiryName(e.target.value)}
                        className="w-full px-3 py-1.5 bg-surface border border-border rounded-lg focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-ink-muted mb-1">{isRtl ? "رقم الجوال" : "Mobile Phone"}</label>
                      <input
                        type="tel"
                        required
                        value={inquiryPhone}
                        onChange={(e) => setInquiryPhone(e.target.value)}
                        placeholder="+974"
                        className="w-full px-3 py-1.5 bg-surface border border-border rounded-lg focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-ink-muted mb-1">{isRtl ? "البريد الإلكتروني" : "Email Address"}</label>
                      <input
                        type="email"
                        value={inquiryEmail}
                        onChange={(e) => setInquiryEmail(e.target.value)}
                        className="w-full px-3 py-1.5 bg-surface border border-border rounded-lg focus:outline-none"
                      />
                    </div>

                    <button
                      type="submit"
                      className="w-full py-2 bg-gold hover:bg-gold-hover text-black font-bold text-xs rounded-lg uppercase tracking-wide cursor-pointer transition-colors flex items-center justify-center gap-1.5"
                    >
                      <Download size={13} />
                      <span>{isRtl ? "حمل الكتيب وتفاصيل الأسعار" : "Download Brochure & PDF"}</span>
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
