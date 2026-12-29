from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_request_object import SignatureRequestObject
from ..models.signature_request_status import SignatureRequestStatus
from typing import cast

if TYPE_CHECKING:
  from ..models.price import Price
  from ..models.signature_request_metadata import SignatureRequestMetadata
  from ..models.signature_request_options import SignatureRequestOptions
  from ..models.signature_request_result_type_0 import SignatureRequestResultType0
  from ..models.signature_request_signature_fields_item import SignatureRequestSignatureFieldsItem
  from ..models.signature_request_signer import SignatureRequestSigner
  from ..models.signature_request_tracking import SignatureRequestTracking





T = TypeVar("T", bound="SignatureRequest")



@_attrs_define
class SignatureRequest:
    """ 
        Attributes:
            id (str):
            object_ (SignatureRequestObject):
            livemode (bool):
            created (str):
            updated (str):
            status (SignatureRequestStatus):
            status_detail (None | str):
            file (None | str):
            signer (SignatureRequestSigner):
            options (SignatureRequestOptions):
            signature_fields (list[SignatureRequestSignatureFieldsItem]):
            tracking (SignatureRequestTracking):
            price (Price): Charged at create, in cents. A line stays refundable until its settles_on event. pages settles
                when the first return is received; creation_fee (part of the pages price, not added to it) settles on
                caller_end: a return, a caller cancel or an expiry. outbound_letter (which includes the return envelope and the
                first 3 pages of the document) and outbound_page (each page after those) settle once the letter is mailed;
                attestation when the attestation is done; hold (the first year) and hold_further_year (each further year begun)
                when the original is filed. A release, charged when it is confirmed, adds release and release_postage, which
                settle when staff mail the original. A cancel or an expiry with nothing returned refunds every other line still
                refundable. A request we end (the letter was rejected for mailing, or staff canceled it) refunds every line, the
                creation fee included. amount may differ from quantity times unit_amount (the minimum, and the creation fee
                carved out of pages). total excludes refunded lines.
            result (None | SignatureRequestResultType0):
            webhook_endpoint (None | str):
            expires_at (str):
            data_deleted (bool):
            signer_url (None | str): Only in the create and signer_link responses; never stored or replayed.
            pdf_url (None | str): Only in the create and signer_link responses; never stored or replayed.
            metadata (SignatureRequestMetadata):
     """

    id: str
    object_: SignatureRequestObject
    livemode: bool
    created: str
    updated: str
    status: SignatureRequestStatus
    status_detail: None | str
    file: None | str
    signer: SignatureRequestSigner
    options: SignatureRequestOptions
    signature_fields: list[SignatureRequestSignatureFieldsItem]
    tracking: SignatureRequestTracking
    price: Price
    result: None | SignatureRequestResultType0
    webhook_endpoint: None | str
    expires_at: str
    data_deleted: bool
    signer_url: None | str
    pdf_url: None | str
    metadata: SignatureRequestMetadata
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.price import Price # noqa: PLC0415
        from ..models.signature_request_metadata import SignatureRequestMetadata # noqa: PLC0415
        from ..models.signature_request_options import SignatureRequestOptions # noqa: PLC0415
        from ..models.signature_request_result_type_0 import SignatureRequestResultType0 # noqa: PLC0415
        from ..models.signature_request_signature_fields_item import SignatureRequestSignatureFieldsItem # noqa: PLC0415
        from ..models.signature_request_signer import SignatureRequestSigner # noqa: PLC0415
        from ..models.signature_request_tracking import SignatureRequestTracking # noqa: PLC0415
        id = self.id

        object_ = self.object_.value

        livemode = self.livemode

        created = self.created

        updated = self.updated

        status = self.status.value

        status_detail: None | str
        status_detail = self.status_detail

        file: None | str
        file = self.file

        signer = self.signer.to_dict()

        options = self.options.to_dict()

        signature_fields = []
        for signature_fields_item_data in self.signature_fields:
            signature_fields_item = signature_fields_item_data.to_dict()
            signature_fields.append(signature_fields_item)



        tracking = self.tracking.to_dict()

        price = self.price.to_dict()

        result: dict[str, Any] | None
        if isinstance(self.result, SignatureRequestResultType0):
            result = self.result.to_dict()
        else:
            result = self.result

        webhook_endpoint: None | str
        webhook_endpoint = self.webhook_endpoint

        expires_at = self.expires_at

        data_deleted = self.data_deleted

        signer_url: None | str
        signer_url = self.signer_url

        pdf_url: None | str
        pdf_url = self.pdf_url

        metadata = self.metadata.to_dict()


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "id": id,
            "object": object_,
            "livemode": livemode,
            "created": created,
            "updated": updated,
            "status": status,
            "status_detail": status_detail,
            "file": file,
            "signer": signer,
            "options": options,
            "signature_fields": signature_fields,
            "tracking": tracking,
            "price": price,
            "result": result,
            "webhook_endpoint": webhook_endpoint,
            "expires_at": expires_at,
            "data_deleted": data_deleted,
            "signer_url": signer_url,
            "pdf_url": pdf_url,
            "metadata": metadata,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.price import Price # noqa: PLC0415
        from ..models.signature_request_metadata import SignatureRequestMetadata # noqa: PLC0415
        from ..models.signature_request_options import SignatureRequestOptions # noqa: PLC0415
        from ..models.signature_request_result_type_0 import SignatureRequestResultType0 # noqa: PLC0415
        from ..models.signature_request_signature_fields_item import SignatureRequestSignatureFieldsItem # noqa: PLC0415
        from ..models.signature_request_signer import SignatureRequestSigner # noqa: PLC0415
        from ..models.signature_request_tracking import SignatureRequestTracking # noqa: PLC0415
        d = dict(src_dict)
        id = d.pop("id")

        object_ = SignatureRequestObject(d.pop("object"))




        livemode = d.pop("livemode")

        created = d.pop("created")

        updated = d.pop("updated")

        status = SignatureRequestStatus(d.pop("status"))




        def _parse_status_detail(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        status_detail = _parse_status_detail(d.pop("status_detail"))


        def _parse_file(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        file = _parse_file(d.pop("file"))


        signer = SignatureRequestSigner.from_dict(d.pop("signer"))




        options = SignatureRequestOptions.from_dict(d.pop("options"))




        signature_fields = []
        _signature_fields = d.pop("signature_fields")
        for signature_fields_item_data in (_signature_fields):
            signature_fields_item = SignatureRequestSignatureFieldsItem.from_dict(signature_fields_item_data)



            signature_fields.append(signature_fields_item)


        tracking = SignatureRequestTracking.from_dict(d.pop("tracking"))




        price = Price.from_dict(d.pop("price"))




        def _parse_result(data: object) -> None | SignatureRequestResultType0:
            if data is None:
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                result_type_0 = SignatureRequestResultType0.from_dict(data)



                return result_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | SignatureRequestResultType0, data)

        result = _parse_result(d.pop("result"))


        def _parse_webhook_endpoint(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        webhook_endpoint = _parse_webhook_endpoint(d.pop("webhook_endpoint"))


        expires_at = d.pop("expires_at")

        data_deleted = d.pop("data_deleted")

        def _parse_signer_url(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        signer_url = _parse_signer_url(d.pop("signer_url"))


        def _parse_pdf_url(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        pdf_url = _parse_pdf_url(d.pop("pdf_url"))


        metadata = SignatureRequestMetadata.from_dict(d.pop("metadata"))




        signature_request = cls(
            id=id,
            object_=object_,
            livemode=livemode,
            created=created,
            updated=updated,
            status=status,
            status_detail=status_detail,
            file=file,
            signer=signer,
            options=options,
            signature_fields=signature_fields,
            tracking=tracking,
            price=price,
            result=result,
            webhook_endpoint=webhook_endpoint,
            expires_at=expires_at,
            data_deleted=data_deleted,
            signer_url=signer_url,
            pdf_url=pdf_url,
            metadata=metadata,
        )


        signature_request.additional_properties = d
        return signature_request

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
