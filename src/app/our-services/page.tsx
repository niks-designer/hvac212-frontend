export const dynamic = "force-dynamic";

import { FlexibleContentRenderer } from "@/components/FlexibleContentRenderer";
import { getPageContentBySlug } from "@/lib/wordpress";
import { generatePageMetadata } from "@/lib/seo";
import { Section } from "lucide-react";

export async function generateMetadata() {
    return generatePageMetadata("our-services");
}

export default async function OurServicesPage() {
    const flexibleContent = await getPageContentBySlug("our-services");

    return (
        <div className="min-h-screen">
            {flexibleContent.length > 0 ? (
                <FlexibleContentRenderer
                    sections={flexibleContent}
                    sectionClassNames={{
                        our_approach: "py-10 lg:py-16",
                        section_heading:
                            "py-10 border-t border-white/10 first:border-t-0",
                    }}
                />
            ) : (
                <section className="px-4 py-24 text-center md:px-8 lg:px-16">
                    <div className="bg-secondary mx-auto max-w-3xl rounded-2xl border border-white/10 p-12">
                        <h1 className="text-3xl font-bold">Our Services</h1>
                        <p className="mt-4">
                            Content for this page will appear here once it is
                            added in WordPress.
                        </p>
                    </div>
                </section>
            )}
        </div>
    );
}
